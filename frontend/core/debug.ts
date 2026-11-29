const DEBUG_KEY = "steam-shortcut-news.debug";
const PREFIX = "[shortcut-news]";

/** Debug output is off by default. Set localStorage "steam-shortcut-news.debug" to "1" to see it. */
export function debugEnabled(): boolean {
    try {
        return localStorage.getItem(DEBUG_KEY) === "1";
    } catch {
        return false;
    }
}

export function debugLog(...args: unknown[]): void {
    if (debugEnabled()) {
        console.log(PREFIX, ...args);
    }
}

/** Always-on informational output; Steam writes it to the webhelper log. */
export function info(...args: unknown[]): void {
    console.log(PREFIX, ...args);
}

export function warn(...args: unknown[]): void {
    console.warn(PREFIX, ...args);
}

export function reportError(...args: unknown[]): void {
    console.error(PREFIX, ...args);
}
