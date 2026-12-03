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
import { fetchLocalSchema, localSchemaPayload, type LocalSchema } from "./local-schema";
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
    /** True when the list came from the emulator's steam_settings schema, not Steam. */
    localSchema: boolean;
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
 * Bumped by invalidateOwnedGames(). A response from an older generation still reaches
 * its caller but must not repopulate the cache after the user asked for a fresh read.
 */
let ownedGeneration = 0;
/** Identical achievement loads share one request set while the first one is in flight. */
const achievementsInFlight = new Map<string, Promise<AchievementView>>();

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
    if (!context.steamidKnown || !context.steamid64) {
        // A valid but unknown account is not an error: ownership simply stays unknown.
        return { games: null, visible: false, error: null };
    }

    const key = `${apiKey}|${context.steamid64}`;

    if (!options.force && ownedCache && ownedCache.key === key && ownedCache.expires > Date.now()) {
        return { games: ownedCache.games, visible: ownedCache.visible, error: null };
    }

    if (!options.force && ownedInFlight && ownedInFlight.key === key) {
        return ownedInFlight.promise;
    }

    const generation = ownedGeneration;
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
        // invalidateOwnedGames() may have run while this request was in flight: a
        // stale answer must not poison the cache for a fresh hour. The caller still
        // gets the answer it asked for.
        if (generation === ownedGeneration) {
            ownedCache = snapshot;
        }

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
    ownedGeneration += 1;
    ownedCache = null;
    ownedInFlight = null;
}

/**
 * Persist a resolved mapping unless a manual choice arrived while the resolution was
 * running: an explicit user decision always wins over an in-flight auto guess.
 */
function remember(mapping: Mapping): Mapping {
    const all = loadMapping();
    const key = String(mapping.appid);
    const existing = all[key];
    if (existing && existing.source === "manual") {
        return existing;
    }
    all[key] = mapping;
    saveMapping(all);
    return mapping;
}

/** A mapping that must not be re-resolved: explicit, library-confirmed, or verified. */
function isFinalMapping(mapping: Mapping): boolean {
    if (mapping.source === "manual" || mapping.source === "owned") {
        return true;
    }
    return mapping.source === "store" && mapping.verified === true;
}

/**
 * Map a shortcut to a Steam AppID.
 * A manual/owned/verified mapping always wins. A legacy unverified store guess is
 * retried once; if the retry fails the old entry is returned unchanged. A fresh
 * store guess is persisted only after appdetails confirmed it.
 */
export async function resolveShortcut(
    shortcut: ShortcutRef,
    config: Config,
): Promise<Mapping | null> {
    const cached = loadMapping()[String(shortcut.appid)];
    if (cached && isFinalMapping(cached)) {
        return cached;
    }
    if (!config.autoResolve) {
        return cached ?? null;
    }

    const resolved = await resolveFromScratch(shortcut, config);
    return resolved ?? cached ?? null;
}

/** Owned-game lookup, then the store search, where appdetails must confirm the match. */
async function resolveFromScratch(
    shortcut: ShortcutRef,
    config: Config,
): Promise<Mapping | null> {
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

    for (const candidate of candidates) {
        const details = await fetchAppDetails(candidate.item.id, config.language);
        if (details.error) {
            continue;
        }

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

    // Every candidate was rejected, or appdetails never answered (transient outage,
    // older backend). Either way this is a guess: never persist it, because a stored
    // mapping wins forever and would never be retried.
    return null;
}

function safeAppId(value: number, fallback: number): number {
    return typeof value === "number" && Number.isSafeInteger(value) && value > 0 ? value : fallback;
}

/** Everything that changes an achievement view: two different keys never share one answer. */
function achievementsKey(
    steamAppId: number,
    config: Config,
    shortcutAppId: number | null | undefined,
    steamid: string,
    exePath: string,
): string {
    return [
        steamAppId,
        (config.apiKey || "").trim(),
        config.language,
        config.readEmulatorStores === false ? "0" : "1",
        shortcutAppId ?? 0,
        steamid,
        exePath,
    ].join("|");
}

/**
 * Achievement list, personal progress and worldwide rarity for one game.
 * Ownership is fetched first so GetPlayerAchievements is never asked for a game
 * the library does not contain; the owned flag stays tri-state.
 * Concurrent identical loads (e.g. the page and the side panel mounting together)
 * share one request set; the entry is dropped as soon as that set settles.
 */
export async function loadAchievementsFor(
    steamAppId: number,
    config: Config,
    shortcutAppId?: number | null,
    exePath?: string | null,
): Promise<AchievementView> {
    const hasApiKey = (config.apiKey || "").trim().length > 0;
    const localExe = (exePath || "").trim();

    if (!hasApiKey) {
        // Without a key Steam cannot answer; the emulator's own schema still
        // lists every achievement, and its store still holds the progress.
        const [local, emulatorResult] = await Promise.all([
            localExe ? fetchLocalSchema(localExe) : Promise.resolve(null),
            config.readEmulatorStores === false
                ? Promise.resolve(ok(null))
                : fetchEmulatorProgress(steamAppId, shortcutAppId),
        ]);
        const emulator = emulatorResult.error ? null : emulatorResult.data;
        const model = local
            ? buildAchievements(localSchemaPayload(local, steamAppId), null, null, emulator)
            : null;
        return {
            achievements: model ? model.achievements : [],
            owned: null,
            hasApiKey: false,
            progressSource: model ? model.progressSource : null,
            progressError: null,
            listError: null,
            localStore: emulator,
            localSchema: local !== null,
        };
    }

    const ownedResult = await getOwnedGames(config);
    const owned: boolean | null =
        ownedResult.games === null ? null : ownedResult.games.some((game) => game.appid === steamAppId);

    const context = await getContext();
    // Without a proven SteamID, GetPlayerAchievements would describe the wrong account.
    const steamidKnown = context !== null && context.steamidKnown && context.steamid64.length > 0;
    const askPlayer = owned !== false && steamidKnown;

    // Concurrent identical loads share one request set: the page and the side panel
    // can mount for the same game in the same tick and must not ask Steam twice.
    const key = achievementsKey(
        steamAppId,
        config,
        shortcutAppId,
        context && context.steamidKnown ? context.steamid64 : "",
        localExe,
    );
    const existing = achievementsInFlight.get(key);
    if (existing) {
        return existing;
    }

    const promise = (async (): Promise<AchievementView> => {
        const emulatorTask: Promise<ApiResult<EmulatorProgress | null>> =
            config.readEmulatorStores === false
                ? Promise.resolve(ok(null))
                : fetchEmulatorProgress(steamAppId, shortcutAppId);
        const playerTask: Promise<ApiResult<PlayerPayload> | null> = askPlayer
            ? fetchPlayerStats(config.apiKey, steamAppId, context ? context.steamid64 : "", config.language)
            : Promise.resolve(null);
        const localTask: Promise<LocalSchema | null> = localExe
            ? fetchLocalSchema(localExe)
            : Promise.resolve(null);

        const [schemaResult, globalResult, emulatorResult, playerResult, local] = await Promise.all([
            fetchSchema(config.apiKey, steamAppId, config.language),
            fetchGlobalPercentages(steamAppId),
            emulatorTask,
            playerTask,
            localTask,
        ]);

        const emulator = emulatorResult.error ? null : emulatorResult.data;
        const player = playerResult && !playerResult.error ? playerResult.data : null;
        const global = globalResult.error ? null : globalResult.data;
        const steamModel = buildAchievements(
            schemaResult.error ? null : schemaResult.data,
            player,
            global,
            emulator,
        );
        // A missing or empty Steam schema is exactly where the local one helps:
        // the game still has a list, it just cannot come from the API today.
        const useLocal = steamModel.achievements.length === 0 && local !== null;
        const model = useLocal
            ? buildAchievements(localSchemaPayload(local, steamAppId), player, global, emulator)
            : steamModel;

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
            // "not in library" is explained by owned=false; a missing or unproven account
            // is reported honestly instead of showing fake progress.
            progressError = owned === false ? null : noContextFailure();
        }

        return {
            achievements: model.achievements,
            owned,
            hasApiKey,
            progressSource: model.progressSource,
            progressError,
            listError: useLocal ? null : schemaResult.error,
            localStore: emulator,
            localSchema: useLocal,
        };
    })();

    achievementsInFlight.set(key, promise);
    try {
        return await promise;
    } finally {
        // A newer request may already have replaced this entry.
        if (achievementsInFlight.get(key) === promise) {
            achievementsInFlight.delete(key);
        }
    }
}
