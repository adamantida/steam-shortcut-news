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

/**
 * Launch path of one shortcut, used to find the game folder for an emulator fix.
 * Steam keeps it in the app details store; the overview is the fallback.
 */
export function getShortcutExe(appid: number): string {
    const clean = (value: unknown): string => {
        if (typeof value !== "string") {
            return "";
        }
        const text = value.trim().replace(/^"/, "").replace(/"$/, "");
        return text.length > 3 ? text : "";
    };

    try {
        const store = (window as unknown as {
            appDetailsStore?: {
                GetAppDetails?: (id: number) => { strShortcutExe?: string; strExePath?: string } | null;
                GetAppData?: (id: number) => { strShortcutExe?: string; strExePath?: string } | null;
            };
        }).appDetailsStore;
        const details = store?.GetAppDetails?.(appid) ?? store?.GetAppData?.(appid) ?? null;
        const exe = clean(details?.strShortcutExe) || clean(details?.strExePath);
        if (exe) {
            return exe;
        }
    } catch {
        // fall through to the overview
    }

    try {
        const overview = (window as unknown as {
            appStore?: { GetAppOverviewByAppID?: (id: number) => { strShortcutExe?: string; strExePath?: string } | null };
        }).appStore?.GetAppOverviewByAppID?.(appid);
        return clean(overview?.strShortcutExe) || clean(overview?.strExePath);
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
