import { debugLog, reportError } from "./debug";

const APP_ROUTE = /^\/library\/app\/(\d+)/;
const ROUTE_EVENT = "finished-request";
const POLL_INTERVAL_MS = 1000;

/** Part of the Steam client the library window exposes. Everything is optional, it is internal API. */
export type BrowserManager = {
    m_lastLocation?: { pathname?: string };
    m_browser?: {
        on?: (event: string, listener: () => void) => void;
        off?: (event: string, listener: () => void) => void;
    };
};

export type RouteListener = (appid: number | null) => void;

/**
 * One watcher for the whole plugin. Every subscriber shares a single
 * finished-request listener and a single 1 s m_lastLocation poll, so adding
 * more cards never multiplies timers or duplicate work.
 */
const listeners = new Set<RouteListener>();

let eventHandler: (() => void) | null = null;
let pollTimer: ReturnType<typeof setInterval> | null = null;
let lastNotified: number | null | undefined = undefined;

export function browserManager(): BrowserManager | undefined {
    return (window as unknown as { MainWindowBrowserManager?: BrowserManager }).MainWindowBrowserManager;
}

/** Pathname of the open route, or "" when the client does not expose one. */
export function currentPathname(): string {
    const pathname = browserManager()?.m_lastLocation?.pathname;
    return typeof pathname === "string" ? pathname : "";
}

/** AppID of the game page that is open, or null when the user is somewhere else. */
export function currentAppId(): number | null {
    const match = currentPathname().match(APP_ROUTE);
    return match ? Number(match[1]) : null;
}

function emit(appid: number | null): void {
    for (const listener of Array.from(listeners)) {
        try {
            listener(appid);
        } catch (error) {
            reportError("a route listener failed", error);
        }
    }
}

/** Notify only when the AppID actually changed: finished-request fires for every request. */
function notifyCurrent(): void {
    const appid = currentAppId();
    if (appid === lastNotified) {
        return;
    }
    lastNotified = appid;
    emit(appid);
}

function attachEventListener(): void {
    if (eventHandler) {
        return;
    }
    const browser = browserManager()?.m_browser;
    if (!browser?.on) {
        return;
    }
    const handler = notifyCurrent;
    try {
        browser.on(ROUTE_EVENT, handler);
        eventHandler = handler;
        debugLog("route watcher attached");
    } catch (error) {
        reportError("could not attach the route watcher", error);
    }
}

function detachEventListener(): void {
    const handler = eventHandler;
    eventHandler = null;
    if (!handler) {
        return;
    }
    try {
        browserManager()?.m_browser?.off?.(ROUTE_EVENT, handler);
    } catch {
        // the browser manager is gone together with the window
    }
}

/** Fallback tick: also retries attaching the event listener until the manager exists. */
function poll(): void {
    if (listeners.size === 0) {
        return;
    }
    attachEventListener();
    notifyCurrent();
}

function startWatcher(): void {
    if (pollTimer !== null) {
        return;
    }
    lastNotified = undefined;
    attachEventListener();
    pollTimer = setInterval(poll, POLL_INTERVAL_MS);
    notifyCurrent();
}

function stopWatcher(): void {
    if (pollTimer !== null) {
        clearInterval(pollTimer);
        pollTimer = null;
    }
    detachEventListener();
    lastNotified = undefined;
}

/**
 * Calls the listener with the AppID of the current page, now and after every navigation.
 * The returned function removes the listener; the shared watcher stops with the last one.
 */
export function subscribeToRoute(listener: RouteListener): () => void {
    if (typeof listener !== "function") {
        return () => undefined;
    }

    listeners.add(listener);

    if (listeners.size === 1) {
        startWatcher();
    } else {
        try {
            listener(currentAppId());
        } catch (error) {
            reportError("a route listener failed", error);
        }
    }

    let active = true;
    return () => {
        if (!active) {
            return;
        }
        active = false;
        listeners.delete(listener);
        if (listeners.size === 0) {
            stopWatcher();
        }
    };
}
