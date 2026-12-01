/** Thin wrappers around the Steam client globals. Everything is optional and failure tolerant. */

import { isShortcutAppId } from "./steam";

export { SHORTCUT_APP_TYPE } from "./steam";

export type ShortcutInfo = {
    appid: number;
    name: string;
};

type SteamGlobals = {
    appStore?: {
        GetAppOverviewByAppID?: (appid: number) => { display_name?: string; app_type?: number } | undefined;
        allApps?: Array<{ appid: number; display_name?: string }>;
    };
    collectionStore?: {
        allAppsCollection?: { allApps?: Array<{ appid: number; display_name?: string }> };
    };
};

function globals(): SteamGlobals {
    return window as unknown as SteamGlobals;
}

/**
 * A shortcut has app_type 1073741824. If the overview is missing (the store is still
 * loading, or an internal API changed), the high bit of a shortcut AppID is a safe fallback.
 */
export function isShortcut(appid: number): boolean {
    try {
        const overview = globals().appStore?.GetAppOverviewByAppID?.(appid);
        if (overview && typeof overview.app_type === "number") {
            return isShortcutAppId(appid, overview.app_type);
        }
    } catch {
        // fall through to the AppID fallback
    }
    return isShortcutAppId(appid);
}

export function getAppName(appid: number): string {
    try {
        const overview = globals().appStore?.GetAppOverviewByAppID?.(appid);
        if (overview?.display_name) {
            return overview.display_name;
        }
    } catch {
        // fall through to the collection scan
    }

    try {
        const apps = globals().collectionStore?.allAppsCollection?.allApps ?? [];
        const found = apps.find((app) => app.appid === appid);
        if (found?.display_name) {
            return found.display_name;
        }
    } catch {
        // ignore
    }

    try {
        const apps = globals().appStore?.allApps ?? [];
        const found = apps.find((app) => app.appid === appid);
        if (found?.display_name) {
            return found.display_name;
        }
    } catch {
        // ignore
    }

    return `App ${appid}`;
}

/** A Steam object that may describe one shortcut's launch path. */
export type ShortcutExeSource = {
    strShortcutExe?: unknown;
    strExePath?: unknown;
    /** Whichever AppID field the object carries; used to reject a wrong answer. */
    appid?: unknown;
    unAppID?: unknown;
    nAppID?: unknown;
    m_unAppID?: unknown;
};

function cleanExe(value: unknown): string {
    if (typeof value !== "string") {
        return "";
    }
    const text = value.trim().replace(/^"/, "").replace(/"$/, "");
    return text.length > 3 ? text : "";
}

/**
 * The launch path a Steam object describes, but only when the object belongs to
 * `appid`. Steam's details store can answer with the last loaded app's details
 * (Dragon's Dogma 2's path showed up for every other shortcut), so an object
 * that names a different AppID is rejected instead of trusted.
 */
export function shortcutExeFrom(appid: number, source: ShortcutExeSource | null | undefined): string {
    if (!source || typeof source !== "object") {
        return "";
    }
    for (const id of [source.appid, source.unAppID, source.nAppID, source.m_unAppID]) {
        if (typeof id === "number" && Number.isFinite(id) && id > 0 && id !== appid) {
            return "";
        }
    }
    return cleanExe(source.strShortcutExe) || cleanExe(source.strExePath);
}

/**
 * Launch path of one shortcut, used to find the game folder for an emulator fix.
 * The per-AppID overview answers first; the details store is only trusted when
 * the object proves it belongs to this AppID; the library list is the fallback.
 */
export function getShortcutExe(appid: number): string {
    try {
        const overview = (window as unknown as {
            appStore?: {
                GetAppOverviewByAppID?: (id: number) => ShortcutExeSource | null | undefined;
                allApps?: Array<ShortcutExeSource & { appid?: number }>;
            };
        }).appStore?.GetAppOverviewByAppID?.(appid);
        const exe = shortcutExeFrom(appid, overview);
        if (exe) {
            return exe;
        }
    } catch {
        // fall through to the details store
    }

    try {
        const store = (window as unknown as {
            appDetailsStore?: {
                GetAppDetails?: (id: number) => ShortcutExeSource | null | undefined;
                GetAppData?: (id: number) => ShortcutExeSource | null | undefined;
            };
        }).appDetailsStore;
        const details = store?.GetAppDetails?.(appid) ?? store?.GetAppData?.(appid) ?? null;
        const exe = shortcutExeFrom(appid, details);
        if (exe) {
            return exe;
        }
    } catch {
        // fall through to the library list
    }

    try {
        const apps = (window as unknown as {
            appStore?: { allApps?: Array<ShortcutExeSource & { appid?: number }> };
            collectionStore?: { allAppsCollection?: { allApps?: Array<ShortcutExeSource & { appid?: number }> } };
        });
        const collection = apps.collectionStore?.allAppsCollection?.allApps ?? [];
        const store = apps.appStore?.allApps ?? [];
        const found = [...collection, ...store].find((entry) => entry && entry.appid === appid);
        return shortcutExeFrom(appid, found);
    } catch {
        return "";
    }
}

/**
 * Every non-Steam shortcut in the library, alphabetically.
 * null means the library could not be read (the globals are missing or changed after
 * a Steam update), which is not the same as an empty library: callers must render
 * "unknown" for null and "nothing here" only for an actual empty array.
 */
export function getShortcuts(): ShortcutInfo[] | null {
    let apps: Array<{ appid: number; display_name?: string }> | null = null;

    try {
        const collection = globals().collectionStore?.allAppsCollection?.allApps;
        if (Array.isArray(collection)) {
            apps = collection;
        }
    } catch {
        apps = null;
    }

    if (!apps || apps.length === 0) {
        try {
            const all = globals().appStore?.allApps;
            if (Array.isArray(all) && (apps === null || all.length > 0)) {
                apps = all;
            }
        } catch {
            // keep whatever an earlier read proved
        }
    }

    if (!apps) {
        return null;
    }

    const seen = new Set<number>();
    const shortcuts: ShortcutInfo[] = [];

    for (const app of apps) {
        if (!app || typeof app.appid !== "number" || seen.has(app.appid)) {
            continue;
        }
        if (!isShortcut(app.appid)) {
            continue;
        }
        seen.add(app.appid);
        shortcuts.push({ appid: app.appid, name: app.display_name || getAppName(app.appid) });
    }

    return shortcuts.sort((a, b) => a.name.localeCompare(b.name));
}
