import { api_get, get_context } from "./backend";
import type { Context, NewsItem, StoreSearchItem } from "./steam";

const API = "https://api.steampowered.com";
const STORE = "https://store.steampowered.com";

export type SchemaPayload = {
    game?: {
        availableGameStats?: {
            achievements?: Array<{
                name: string;
                defaultvalue?: number;
                hidden?: number | boolean;
                displayName?: string;
                description?: string;
                icon?: string;
                icongray?: string;
            }>;
        };
    };
};

export type PlayerPayload = {
    playerstats?: {
        success?: boolean;
        error?: string;
        achievements?: Array<{
            apiname: string;
            achieved?: number;
            unlocktime?: number;
            name?: string;
            description?: string;
        }>;
    };
};

export type GlobalPayload = {
    achievementpercentages?: {
        achievements?: Array<{ name: string; percent: string }>;
    };
};

/** Calls the backend proxy and parses JSON, returning null for any failure. */
async function getJson<T>(url: string): Promise<T | null> {
    const endpoint = url.split("?")[0];
    try {
        const raw = await api_get({ url });
        if (!raw) {
            console.warn("[shortcut-news] empty answer from", endpoint);
            return null;
        }
        const parsed = JSON.parse(raw) as T & { error?: string };
        if (parsed && typeof parsed === "object" && parsed.error) {
            console.warn("[shortcut-news] request failed", endpoint, parsed.error);
            return null;
        }
        return parsed as T;
    } catch (error) {
        console.warn("[shortcut-news] request threw", endpoint, String(error));
        return null;
    }
}

export async function fetchContext(): Promise<Context | null> {
    try {
        const raw = await get_context();
        const parsed = JSON.parse(raw) as Context;
        return parsed && parsed.steamid64 ? parsed : null;
    } catch {
        return null;
    }
}

/**
 * Store search needs `cc`, without it Steam answers with an empty list.
 * English names are searched first because shortcut names are usually the English ones,
 * the client language is only a fallback for localised titles.
 */
export async function searchStore(term: string, language: string): Promise<StoreSearchItem[]> {
    if (!term) {
        return [];
    }

    const build = (lang: string): string =>
        `${STORE}/api/storesearch/?term=${encodeURIComponent(term)}&cc=us&l=${encodeURIComponent(lang)}`;

    const english = await getJson<{ items?: StoreSearchItem[] }>(build("english"));
    const englishItems = (english?.items ?? []).filter((item) => item.type === "app");
    if (englishItems.length > 0) {
        return englishItems;
    }

    if (language && language !== "english") {
        const translated = await getJson<{ items?: StoreSearchItem[] }>(build(language));
        return (translated?.items ?? []).filter((item) => item.type === "app");
    }

    return [];
}

export async function fetchNews(steamAppId: number, language: string, count = 20): Promise<NewsItem[]> {
    const url =
        `${API}/ISteamNews/GetNewsForApp/v2/?appid=${steamAppId}&count=${count}` +
        `&maxlength=600&format=json&l=${encodeURIComponent(language)}`;
    const data = await getJson<{ appnews?: { newsitems?: NewsItem[] } }>(url);
    return data?.appnews?.newsitems ?? [];
}

export type OwnedGame = {
    appid: number;
    name: string;
};

/** Games in the account's library. Also the most reliable way to map a shortcut name to an AppID. */
export async function fetchOwnedGames(apiKey: string, steamid64: string): Promise<OwnedGame[]> {
    if (!apiKey || !steamid64) {
        return [];
    }
    const url =
        `${API}/IPlayerService/GetOwnedGames/v1/?key=${encodeURIComponent(apiKey)}` +
        `&steamid=${encodeURIComponent(steamid64)}&include_appinfo=1&include_played_free_games=1&format=json`;
    const data = await getJson<{ response?: { games?: Array<{ appid: number; name?: string }> } }>(url);
    const games = data?.response?.games ?? [];
    return games
        .filter((game) => typeof game.appid === "number")
        .map((game) => ({ appid: game.appid, name: game.name || "" }));
}

export async function fetchSchema(apiKey: string, steamAppId: number, language: string): Promise<SchemaPayload | null> {
    if (!apiKey) {
        return null;
    }
    const url =
        `${API}/ISteamUserStats/GetSchemaForGame/v2/?key=${encodeURIComponent(apiKey)}` +
        `&appid=${steamAppId}&l=${encodeURIComponent(language)}&format=json`;
    return getJson<SchemaPayload>(url);
}

export async function fetchPlayerStats(
    apiKey: string,
    steamAppId: number,
    steamid64: string,
    language: string,
): Promise<PlayerPayload | null> {
    if (!apiKey || !steamid64) {
        return null;
    }
    const url =
        `${API}/ISteamUserStats/GetPlayerAchievements/v1/?key=${encodeURIComponent(apiKey)}` +
        `&appid=${steamAppId}&steamid=${encodeURIComponent(steamid64)}&l=${encodeURIComponent(language)}&format=json`;
    return getJson<PlayerPayload>(url);
}

export async function fetchGlobalPercentages(steamAppId: number): Promise<GlobalPayload | null> {
    const url = `${API}/ISteamUserStats/GetGlobalAchievementPercentagesForApp/v2/?gameid=${steamAppId}&format=json`;
    return getJson<GlobalPayload>(url);
}
