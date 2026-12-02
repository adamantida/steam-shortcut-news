import { warn } from "./debug";
import type { Mapping, MappingSource } from "./steam";

export const CONFIG_KEY = "steam-shortcut-news.config";
export const MAPPING_KEY = "steam-shortcut-news.mapping";
/** Card -> page selection, owned by the UI; the key lives here so both sides agree. */
export const OPEN_APPID_KEY = "steam-shortcut-news.open-appid";
export const OPEN_TAB_KEY = "steam-shortcut-news.open-tab";
export type LibraryTab = "news" | "updates" | "achievements";

export type Config = {
    apiKey: string;
    language: string;
    autoResolve: boolean;
    showHiddenAchievements: boolean;
    readEmulatorStores: boolean;
    /** Show a Steam-style toast when a watched emulator store earns an achievement. */
    showUnlockToasts: boolean;
    /** Play the notification sound with the toast and inside the in-game overlay (#28). */
    toastSound: boolean;
};

export const defaultConfig: Config = {
    apiKey: "",
    language: "english",
    autoResolve: true,
    showHiddenAchievements: false,
    readEmulatorStores: true,
    showUnlockToasts: true,
    toastSound: true,
};

const MAPPING_SOURCES: MappingSource[] = ["manual", "owned", "store"];

const STEAM_LANGUAGES = new Set([
    "english",
    "german",
    "french",
    "spanish",
    "italian",
    "portuguese",
    "brazilian",
    "polish",
    "russian",
    "japanese",
    "korean",
    "schinese",
    "tchinese",
    "turkish",
    "thai",
    "vietnamese",
    "ukrainian",
    "czech",
    "danish",
    "dutch",
    "finnish",
    "hungarian",
    "norwegian",
    "romanian",
    "swedish",
    "indonesian",
    "greek",
    "bulgarian",
    "arabic",
    "latam",
]);

/** ISO codes the Steam client can report, mapped to the names the Web API expects. */
const LANGUAGE_CODES: Record<string, string> = {
    en: "english",
    de: "german",
    fr: "french",
    es: "spanish",
    it: "italian",
    pt: "portuguese",
    "pt-br": "brazilian",
    pt_br: "brazilian",
    pl: "polish",
    ru: "russian",
    ja: "japanese",
    ko: "korean",
    zh: "schinese",
    "zh-cn": "schinese",
    zh_cn: "schinese",
    "zh-hans": "schinese",
    "zh-tw": "tchinese",
    zh_tw: "tchinese",
    "zh-hant": "tchinese",
    tr: "turkish",
    th: "thai",
    vi: "vietnamese",
    uk: "ukrainian",
    cs: "czech",
    da: "danish",
    nl: "dutch",
    fi: "finnish",
    hu: "hungarian",
    no: "norwegian",
    nb: "norwegian",
    ro: "romanian",
    sv: "swedish",
    id: "indonesian",
    el: "greek",
    bg: "bulgarian",
    ar: "arabic",
    "es-419": "latam",
    es_419: "latam",
};

function asString(value: unknown): string | null {
    return typeof value === "string" ? value.trim() : null;
}

function asBoolean(value: unknown, fallback: boolean): boolean {
    return typeof value === "boolean" ? value : fallback;
}

function asPositiveInt(value: unknown): number | null {
    return typeof value === "number" && Number.isSafeInteger(value) && value > 0 ? value : null;
}

function normalizeLanguageName(raw: string): string {
    const value = (raw || "").trim();
    if (!value) {
        return defaultConfig.language;
    }

    const lower = value.toLowerCase();
    const mapped = LANGUAGE_CODES[lower];
    if (mapped) {
        return mapped;
    }
    if (STEAM_LANGUAGES.has(lower)) {
        return lower;
    }

    // Region-qualified duplicates like "de-DE" or "pt_BR" fall back to their base code.
    const base = lower.split(/[-_]/)[0];
    return LANGUAGE_CODES[base] ?? defaultConfig.language;
}

/** Steam client language, mapped from ISO codes to the API's language names. */
export function detectLanguage(): string {
    let raw = "";
    try {
        const client = (window as unknown as { SteamClient?: { Settings?: { GetCurrentLanguage?: () => unknown } } })
            .SteamClient;
        const language = client?.Settings?.GetCurrentLanguage?.();
        if (typeof language === "string") {
            raw = language;
        }
    } catch {
        raw = "";
    }
    return normalizeLanguageName(raw);
}

/**
 * Steam's language call is asynchronous, so the synchronous helper above only
 * sees a cached or default value. This resolves the real client language once.
 */
export async function detectLanguageAsync(): Promise<string> {
    try {
        const client = (window as unknown as {
            SteamClient?: { Settings?: { GetCurrentLanguage?: () => Promise<unknown> | unknown } };
        }).SteamClient;
        const value = await client?.Settings?.GetCurrentLanguage?.();
        if (typeof value === "string" && value.trim()) {
            return normalizeLanguageName(value);
        }
    } catch {
        // fall through to the navigator hint
    }
    try {
        const nav = typeof navigator !== "undefined" ? navigator.language : "";
        if (nav) {
            return normalizeLanguageName(nav);
        }
    } catch {
        // ignore a missing navigator
    }
    return defaultConfig.language;
}

function normalizeLanguage(value: unknown): string {
    const raw = asString(value);
    return raw ? normalizeLanguageName(raw) : detectLanguage();
}

/** Unknown or corrupt values become a valid, complete Config; never throws. */
export function sanitizeConfig(raw: unknown): Config {
    const value = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};

    return {
        apiKey: asString(value.apiKey) ?? defaultConfig.apiKey,
        language: normalizeLanguage(value.language),
        autoResolve: asBoolean(value.autoResolve, defaultConfig.autoResolve),
        showHiddenAchievements: asBoolean(value.showHiddenAchievements, defaultConfig.showHiddenAchievements),
        readEmulatorStores: asBoolean(value.readEmulatorStores, defaultConfig.readEmulatorStores),
        showUnlockToasts: asBoolean(value.showUnlockToasts, defaultConfig.showUnlockToasts),
        toastSound: asBoolean(value.toastSound, defaultConfig.toastSound),
    };
}

/** Keep only complete, well-typed mappings, keyed by shortcut AppID; never throws. */
export function sanitizeMapping(raw: unknown): Record<string, Mapping> {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
        return {};
    }

    const result: Record<string, Mapping> = {};

    for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
        const entry = value && typeof value === "object" && !Array.isArray(value)
            ? (value as Record<string, unknown>)
            : null;
        if (!entry) {
            continue;
        }

        const fallbackAppid = asPositiveInt(Number(key));
        const appid = asPositiveInt(entry.appid) ?? fallbackAppid;
        const steamAppId = asPositiveInt(entry.steamAppId);
        if (appid === null || steamAppId === null) {
            continue;
        }

        const source: MappingSource =
            typeof entry.source === "string" && (MAPPING_SOURCES as string[]).includes(entry.source)
                ? (entry.source as MappingSource)
                : "manual";
        const name = typeof entry.name === "string" ? entry.name : "";
        const confirmed = asBoolean(entry.confirmed, source !== "store");

        const mapping: Mapping = { appid, steamAppId, name, source, confirmed };
        if (typeof entry.verified === "boolean") {
            mapping.verified = entry.verified;
        }
        result[String(appid)] = mapping;
    }

    return result;
}

function readRaw(key: string): unknown {
    try {
        const raw = localStorage.getItem(key);
        return raw ? (JSON.parse(raw) as unknown) : null;
    } catch {
        return null;
    }
}

function writeRaw(key: string, value: unknown, label: string): boolean {
    try {
        localStorage.setItem(key, JSON.stringify(value));
        return true;
    } catch {
        // Never log the value: the config holds the API key.
        warn("localStorage refused the " + label + " write");
        return false;
    }
}

export function loadConfig(): Config {
    return sanitizeConfig(readRaw(CONFIG_KEY));
}

/**
 * Persist the config. False when storage refused the write, so the caller can
 * tell the player instead of leaving a control that will not survive a reload.
 * Subscribers are notified either way: they re-read storage, so the UI falls
 * back to the values that were actually saved.
 */
export function saveConfig(config: Config): boolean {
    const saved = writeRaw(CONFIG_KEY, sanitizeConfig(config), "config");
    emitConfig();
    return saved;
}

export function loadMapping(): Record<string, Mapping> {
    return sanitizeMapping(readRaw(MAPPING_KEY));
}

/** Persist the mapping table. False when storage refused the write. */
export function saveMapping(mapping: Record<string, Mapping>): boolean {
    const saved = writeRaw(MAPPING_KEY, sanitizeMapping(mapping), "mapping");
    emitMapping();
    return saved;
}

type Listener = () => void;

const configListeners = new Set<Listener>();
const mappingListeners = new Set<Listener>();

function emit(listeners: Set<Listener>): void {
    for (const listener of Array.from(listeners)) {
        try {
            listener();
        } catch {
            // a broken subscriber must not break the save
        }
    }
}

function emitConfig(): void {
    emit(configListeners);
}

function emitMapping(): void {
    emit(mappingListeners);
}

let storageBound = false;

/** Another window (or another plugin page) changed storage; refresh subscribers. */
function bindStorage(): void {
    if (storageBound || typeof window === "undefined" || typeof window.addEventListener !== "function") {
        return;
    }
    storageBound = true;
    window.addEventListener("storage", (event: StorageEvent) => {
        if (event.key === CONFIG_KEY) {
            emitConfig();
        } else if (event.key === MAPPING_KEY) {
            emitMapping();
        }
    });
}

export function subscribeConfig(listener: Listener): () => void {
    bindStorage();
    configListeners.add(listener);
    return () => {
        configListeners.delete(listener);
    };
}

export function subscribeMapping(listener: Listener): () => void {
    bindStorage();
    mappingListeners.add(listener);
    return () => {
        mappingListeners.delete(listener);
    };
}
