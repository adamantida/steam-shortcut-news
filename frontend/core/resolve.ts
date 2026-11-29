import {
    fetchAppDetails,
    fetchEmulatorProgress,
    fetchGlobalPercentages,
    fetchOwnedGames,
    fetchPlayerStats,
    fetchSchema,
    searchStore,
    type OwnedGame,
    type PlayerPayload,
} from "./api";
import { buildAchievements } from "./achievements-model";
import { getContext } from "./context";
import { classifyPlayerPayload, noContextFailure, ok, type ApiFailure, type ApiResult } from "./errors";
import {
    normalizeName,
    scoreName,
    type Achievement,
    type EmulatorProgress,
    type Mapping,
    type ProgressSource,
} from "./steam";
import { loadMapping, saveMapping, type Config } from "./store";

export type ShortcutRef = {
    appid: number;
    name: string;
};

/** owned is tri-state: null means "we could not see the library", not "not owned". */
export type OwnedGamesResult = {
    games: OwnedGame[] | null;
    visible: boolean;
    error: ApiFailure | null;
};

export type AchievementView = {
    achievements: Achievement[];
    owned: boolean | null;
    hasApiKey: boolean;
    progressSource: ProgressSource | null;
    progressError: ApiFailure | null;
    listError: ApiFailure | null;
    localStore: EmulatorProgress | null;
};

const OWNED_TTL_MS = 60 * 60 * 1000;

type OwnedCacheEntry = {
    key: string;
    games: OwnedGame[] | null;
    visible: boolean;
    expires: number;
};

let ownedCache: OwnedCacheEntry | null = null;
let ownedInFlight: { key: string; promise: Promise<OwnedGamesResult> } | null = null;

/**
 * Games in the account's library, cached for an hour per key + account.
 * A failed lookup is not cached; the backend's negative cache keeps that bounded.
 */
export async function getOwnedGames(
    config: Config,
    options: { force?: boolean } = {},
): Promise<OwnedGamesResult> {
    const apiKey = (config.apiKey || "").trim();
    if (!apiKey) {
        return { games: null, visible: false, error: null };
    }

    const context = await getContext();
    if (!context) {
        return { games: null, visible: false, error: noContextFailure() };
    }

    const key = `${apiKey}|${context.steamid64}`;

    if (!options.force && ownedCache && ownedCache.key === key && ownedCache.expires > Date.now()) {
        return { games: ownedCache.games, visible: ownedCache.visible, error: null };
    }

    if (!options.force && ownedInFlight && ownedInFlight.key === key) {
        return ownedInFlight.promise;
    }

    const promise = (async (): Promise<OwnedGamesResult> => {
        const result = await fetchOwnedGames(apiKey, context.steamid64);
        if (result.error) {
            return { games: null, visible: false, error: result.error };
        }

        const snapshot: OwnedCacheEntry = {
            key,
            // An invisible library is unknown ownership, never "owned nothing".
            games: result.data.visible ? result.data.games : null,
            visible: result.data.visible,
            expires: Date.now() + OWNED_TTL_MS,
        };
        ownedCache = snapshot;

        return { games: snapshot.games, visible: snapshot.visible, error: null };
    })();

    ownedInFlight = { key, promise };
    try {
        return await promise;
    } finally {
        if (ownedInFlight && ownedInFlight.promise === promise) {
            ownedInFlight = null;
        }
    }
}

/** Forget the library cache, e.g. after the user fixes their privacy settings. */
export function invalidateOwnedGames(): void {
    ownedCache = null;
    ownedInFlight = null;
}

function remember(mapping: Mapping): Mapping {
    const all = loadMapping();
    all[String(mapping.appid)] = mapping;
    saveMapping(all);
    return mapping;
}

/**
 * Map a shortcut to a Steam AppID.
 * A cached (possibly manual) mapping always wins; then an exact owned-game match;
 * then the store search, where the best candidate must confirm as a game via appdetails.
 */
export async function resolveShortcut(
    shortcut: ShortcutRef,
    config: Config,
): Promise<Mapping | null> {
    const cached = loadMapping()[String(shortcut.appid)];
    if (cached) {
        return cached;
    }
    if (!config.autoResolve) {
        return null;
    }

    // Resolve the account first: the owned cache and the player stats share it.
    await getContext();

    const owned = await getOwnedGames(config);
    if (owned.games) {
        const wanted = normalizeName(shortcut.name);
        if (wanted) {
            const match = owned.games.find((game) => normalizeName(game.name) === wanted);
            if (match) {
                return remember({
                    appid: shortcut.appid,
                    steamAppId: match.appid,
                    name: match.name,
                    source: "owned",
                    confirmed: true,
                });
            }
        }
    }

    const search = await searchStore(shortcut.name, config.language);
    if (search.error) {
        return null;
    }

    const candidates = search.data
        .map((item) => ({ item, score: scoreName(shortcut.name, item.name) }))
        .filter((candidate) => candidate.score >= 60)
        .sort((left, right) => right.score - left.score)
        .slice(0, 3);

    if (candidates.length === 0) {
        return null;
    }

    let answered = false;
    for (const candidate of candidates) {
        const details = await fetchAppDetails(candidate.item.id, config.language);
        if (details.error) {
            continue;
        }
        answered = true;

        const data = details.data;
        if (!data || data.type !== "game") {
            continue;
        }

        const name = data.name || candidate.item.name;
        if (scoreName(shortcut.name, name) < 60) {
            continue;
        }

        return remember({
            appid: shortcut.appid,
            steamAppId: safeAppId(data.appid, candidate.item.id),
            name,
            source: "store",
            confirmed: false,
            verified: true,
        });
    }

    if (answered) {
        // Every candidate that reached appdetails was rejected: do not guess.
        return null;
    }

    // appdetails is unavailable (older backend); keep the unverified store guess.
    const best = candidates[0].item;
    return remember({
        appid: shortcut.appid,
        steamAppId: best.id,
        name: best.name,
        source: "store",
        confirmed: false,
    });
}

function safeAppId(value: number, fallback: number): number {
    return typeof value === "number" && Number.isSafeInteger(value) && value > 0 ? value : fallback;
}

/**
 * Achievement list, personal progress and worldwide rarity for one game.
 * Ownership is fetched first so GetPlayerAchievements is never asked for a game
 * the library does not contain; the owned flag stays tri-state.
 */
export async function loadAchievementsFor(
    steamAppId: number,
    config: Config,
    shortcutAppId?: number | null,
): Promise<AchievementView> {
    const hasApiKey = (config.apiKey || "").trim().length > 0;

    if (!hasApiKey) {
        return {
            achievements: [],
            owned: null,
            hasApiKey: false,
            progressSource: null,
            progressError: null,
            listError: null,
            localStore: null,
        };
    }

    const ownedResult = await getOwnedGames(config);
    const owned: boolean | null =
        ownedResult.games === null ? null : ownedResult.games.some((game) => game.appid === steamAppId);

    const context = await getContext();
    const askPlayer = owned !== false && context !== null;

    const emulatorTask: Promise<ApiResult<EmulatorProgress | null>> =
        config.readEmulatorStores === false
            ? Promise.resolve(ok(null))
            : fetchEmulatorProgress(steamAppId, shortcutAppId);
    const playerTask: Promise<ApiResult<PlayerPayload> | null> = askPlayer
        ? fetchPlayerStats(config.apiKey, steamAppId, context ? context.steamid64 : "", config.language)
        : Promise.resolve(null);

    const [schemaResult, globalResult, emulatorResult, playerResult] = await Promise.all([
        fetchSchema(config.apiKey, steamAppId, config.language),
        fetchGlobalPercentages(steamAppId),
        emulatorTask,
        playerTask,
    ]);

    const emulator = emulatorResult.error ? null : emulatorResult.data;
    const model = buildAchievements(
        schemaResult.error ? null : schemaResult.data,
        playerResult && !playerResult.error ? playerResult.data : null,
        globalResult.error ? null : globalResult.data,
        emulator,
    );

    let progressError: ApiFailure | null = null;
    if (playerResult) {
        if (playerResult.error) {
            progressError = playerResult.error;
        } else {
            const stats = playerResult.data?.playerstats;
            const payloadFailure = classifyPlayerPayload(stats?.error);
            if (payloadFailure) {
                progressError = payloadFailure;
            } else if (stats?.success === false || (stats?.success !== true && !Array.isArray(stats?.achievements))) {
                progressError = {
                    kind: "http",
                    status: 200,
                    message: "Steam did not return achievement progress for this game",
                };
            }
        }
    } else if (!askPlayer) {
        // "not in library" is explained by owned=false; a missing account is an error.
        progressError = owned === false ? null : noContextFailure();
    }

    return {
        achievements: model.achievements,
        owned,
        hasApiKey,
        progressSource: model.progressSource,
        progressError,
        listError: schemaResult.error,
        localStore: emulator,
    };
}
