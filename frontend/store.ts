import type { Mapping } from "./steam";

export const CONFIG_KEY = "steam-shortcut-news.config";
export const MAPPING_KEY = "steam-shortcut-news.mapping";
export const SEEN_KEY = "steam-shortcut-news.seen";

export type Config = {
    apiKey: string;
    language: string;
    autoResolve: boolean;
    showHiddenAchievements: boolean;
};

export const defaultConfig: Config = {
    apiKey: "",
    language: "english",
    autoResolve: true,
    showHiddenAchievements: false,
};

function readObject<T extends object>(key: string, fallback: T): T {
    try {
        const raw = localStorage.getItem(key);
        if (!raw) {
            return fallback;
        }
        const parsed = JSON.parse(raw);
        return parsed && typeof parsed === "object" ? { ...fallback, ...parsed } : fallback;
    } catch {
        return fallback;
    }
}

export function loadConfig(): Config {
    return readObject<Config>(CONFIG_KEY, defaultConfig);
}

export function saveConfig(config: Config): void {
    try {
        localStorage.setItem(CONFIG_KEY, JSON.stringify(config));
    } catch {
        // storage may be unavailable, the plugin keeps working with in-memory state
    }
}

export function loadMapping(): Record<string, Mapping> {
    try {
        const raw = localStorage.getItem(MAPPING_KEY);
        const parsed = raw ? JSON.parse(raw) : null;
        return parsed && typeof parsed === "object" ? (parsed as Record<string, Mapping>) : {};
    } catch {
        return {};
    }
}

export function saveMapping(mapping: Record<string, Mapping>): void {
    try {
        localStorage.setItem(MAPPING_KEY, JSON.stringify(mapping));
    } catch {
        // ignore
    }
}

export function loadSeen(): Record<string, number> {
    try {
        const raw = localStorage.getItem(SEEN_KEY);
        const parsed = raw ? JSON.parse(raw) : null;
        return parsed && typeof parsed === "object" ? (parsed as Record<string, number>) : {};
    } catch {
        return {};
    }
}

export function saveSeen(seen: Record<string, number>): void {
    try {
        localStorage.setItem(SEEN_KEY, JSON.stringify(seen));
    } catch {
        // ignore
    }
}

/** Steam language name, used for achievement text and store search. */
export function detectLanguage(): string {
    try {
        const client = (window as unknown as { SteamClient?: any }).SteamClient;
        const language = client?.Settings?.GetCurrentLanguage?.();
        if (typeof language === "string" && language.length > 0) {
            return language;
        }
    } catch {
        // fall through
    }
    return defaultConfig.language;
}
