import { OPEN_APPID_KEY, OPEN_TAB_KEY, type LibraryTab } from "./store";

/**
 * Card -> page hand-off: the card only needs to say which shortcut the player was
 * looking at, the page owns the selection UI. Consume once so a later visit does not
 * jump back to an old game.
 */
export function rememberSelection(appid: number | null | undefined): void {
    if (typeof appid !== "number" || !Number.isSafeInteger(appid) || appid <= 0) {
        return;
    }
    try {
        localStorage.setItem(OPEN_APPID_KEY, String(appid));
    } catch {
        // storage is optional; the page falls back to its first shortcut
    }
}

export function peekSelection(): number | null {
    try {
        const raw = localStorage.getItem(OPEN_APPID_KEY);
        if (!raw) {
            return null;
        }
        const appid = Number(raw);
        return Number.isSafeInteger(appid) && appid > 0 ? appid : null;
    } catch {
        return null;
    }
}

/** Read and clear the pending selection. */
export function takeSelection(): number | null {
    const appid = peekSelection();
    try {
        localStorage.removeItem(OPEN_APPID_KEY);
    } catch {
        // ignore
    }
    return appid;
}

export function rememberTab(tab: LibraryTab): void {
    try {
        localStorage.setItem(OPEN_TAB_KEY, tab);
    } catch {
        // storage is optional
    }
}

/** Read and clear the tab the card/side panel asked for. */
export function takeTab(): LibraryTab | null {
    try {
        const raw = localStorage.getItem(OPEN_TAB_KEY);
        localStorage.removeItem(OPEN_TAB_KEY);
        return raw === "news" || raw === "updates" || raw === "achievements" ? raw : null;
    } catch {
        return null;
    }
}
