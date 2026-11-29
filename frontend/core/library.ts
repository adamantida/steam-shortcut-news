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

/** Every non-Steam shortcut in the library, alphabetically. */
export function getShortcuts(): ShortcutInfo[] {
    let apps: Array<{ appid: number; display_name?: string }> = [];

    try {
        apps = globals().collectionStore?.allAppsCollection?.allApps ?? [];
    } catch {
        apps = [];
    }

    if (apps.length === 0) {
        try {
            apps = globals().appStore?.allApps ?? [];
        } catch {
            apps = [];
        }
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
