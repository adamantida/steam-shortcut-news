const APP_ROUTE = /^\/library\/app\/(\d+)/;

/** Part of the Steam client the library window exposes. Everything is optional, it is internal API. */
export type BrowserManager = {
    m_lastLocation?: { pathname?: string };
    m_browser?: {
        on?: (event: string, listener: () => void) => void;
        off?: (event: string, listener: () => void) => void;
    };
};

export function browserManager(): BrowserManager | undefined {
    return (window as unknown as { MainWindowBrowserManager?: BrowserManager }).MainWindowBrowserManager;
}

/** AppID of the game page that is open, or null when the user is somewhere else. */
export function currentAppId(): number | null {
    const match = (browserManager()?.m_lastLocation?.pathname ?? "").match(APP_ROUTE);
    return match ? Number(match[1]) : null;
}

/**
 * Calls the listener with the AppID of the current page, now and after every navigation.
 * The manager is not available right after the plugin loads, so it is retried for a while.
 */
export function subscribeToRoute(listener: (appid: number | null) => void): () => void {
    let handler: (() => void) | null = null;
    let timer: ReturnType<typeof setInterval> | null = null;
    let attempts = 0;

    const notify = (): void => listener(currentAppId());

    const attach = (): boolean => {
        const manager = browserManager();
        if (!manager?.m_browser?.on) {
            return false;
        }
        handler = notify;
        manager.m_browser.on("finished-request", handler);
        notify();
        if (timer) {
            clearInterval(timer);
            timer = null;
        }
        return true;
    };

    if (!attach()) {
        timer = setInterval(() => {
            attempts += 1;
            if (attach() || attempts > 40) {
                if (timer) {
                    clearInterval(timer);
                    timer = null;
                }
            }
        }, 500);
    }

    return () => {
        if (timer) {
            clearInterval(timer);
            timer = null;
        }
        try {
            if (handler) {
                browserManager()?.m_browser?.off?.("finished-request", handler);
            }
        } catch {
            // the router is gone together with the window
        }
    };
}
