import { fetchOwnedGames, searchStore, type OwnedGame } from "./api";
import { normalizeName, pickBestMatch, type Context, type Mapping } from "./steam";
import { loadMapping, saveMapping, type Config } from "./store";

export type ShortcutRef = {
    appid: number;
    name: string;
};

let ownedCache: OwnedGame[] | null | undefined;

export function resetOwnedCache(): void {
    ownedCache = undefined;
}

/** Games in the account's library, fetched once per session. */
export async function getOwnedGames(config: Config, context: Context | null): Promise<OwnedGame[] | null> {
    if (ownedCache !== undefined) {
        return ownedCache;
    }
    if (!config.apiKey || !context?.steamid64) {
        ownedCache = null;
        return null;
    }
    const games = await fetchOwnedGames(config.apiKey, context.steamid64);
    ownedCache = games.length > 0 ? games : null;
    return ownedCache;
}

function remember(mapping: Mapping): Mapping {
    const all = loadMapping();
    all[String(mapping.appid)] = mapping;
    saveMapping(all);
    return mapping;
}

/**
 * Map a shortcut to a Steam AppID.
 * Manual override wins, then an exact name match among owned games, then the store search.
 */
export async function resolveShortcut(
    shortcut: ShortcutRef,
    config: Config,
    context: Context | null,
): Promise<Mapping | null> {
    const cached = loadMapping()[String(shortcut.appid)];
    if (cached) {
        return cached;
    }
    if (!config.autoResolve) {
        return null;
    }

    const owned = await getOwnedGames(config, context);
    if (owned) {
        const wanted = normalizeName(shortcut.name);
        const match = owned.find((game) => normalizeName(game.name) === wanted);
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

    const items = await searchStore(shortcut.name, config.language);
    const best = pickBestMatch(shortcut.name, items);
    if (!best) {
        return null;
    }

    return remember({
        appid: shortcut.appid,
        steamAppId: best.id,
        name: best.name,
        source: "store",
        confirmed: false,
    });
}
