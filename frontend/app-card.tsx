import { DialogButton, Navigation } from "@steambrew/client";
import { useEffect, useRef, useState } from "react";
import { fetchContext, fetchNews } from "./api";
import { getAppName, isShortcut } from "./library";
import { resolveShortcut } from "./resolve";
import { stripHtml, type Context, type Mapping, type NewsItem } from "./steam";
import { loadConfig } from "./store";

type Status = "idle" | "loading" | "ready" | "none";

const APP_ROUTE = /^\/library\/app\/(\d+)/;

type BrowserManager = {
    m_lastLocation?: { pathname?: string };
    m_browser?: {
        on?: (event: string, listener: () => void) => void;
        off?: (event: string, listener: () => void) => void;
    };
};

function currentAppId(): number | null {
    const manager = (window as unknown as { MainWindowBrowserManager?: BrowserManager }).MainWindowBrowserManager;
    const path = manager?.m_lastLocation?.pathname ?? "";
    const match = path.match(APP_ROUTE);
    return match ? Number(match[1]) : null;
}

/**
 * A news card that follows the game page of a non-Steam shortcut.
 * Rendered as a global component, so it does not depend on Steam's internal DOM.
 */
export function AppPageNewsCard(): JSX.Element {
    const [appid, setAppid] = useState<number | null>(() => currentAppId());
    const [mapping, setMapping] = useState<Mapping | null>(null);
    const [items, setItems] = useState<NewsItem[]>([]);
    const [status, setStatus] = useState<Status>("idle");
    const [collapsed, setCollapsed] = useState(false);
    const contextRef = useRef<Context | null>(null);

    useEffect(() => {
        console.log("[shortcut-news] card mounted, appid:", currentAppId());
    }, []);

    useEffect(() => {
        void fetchContext().then((value) => {
            contextRef.current = value;
        });
    }, []);

    // Follow the Steam router: the card belongs to the page that is currently open.
    useEffect(() => {
        let listener: (() => void) | null = null;
        let timer: ReturnType<typeof setInterval> | null = null;
        let attempts = 0;

        const attach = (): boolean => {
            const manager = (window as unknown as { MainWindowBrowserManager?: BrowserManager }).MainWindowBrowserManager;
            if (!manager?.m_browser?.on) {
                return false;
            }
            listener = () => setAppid(currentAppId());
            manager.m_browser.on("finished-request", listener);
            setAppid(currentAppId());
            console.log("[shortcut-news] router listener attached, appid:", currentAppId());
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
            }
            try {
                const manager = (window as unknown as { MainWindowBrowserManager?: BrowserManager }).MainWindowBrowserManager;
                if (listener) {
                    manager?.m_browser?.off?.("finished-request", listener);
                }
            } catch {
                // the router is gone together with the window
            }
        };
    }, []);

    useEffect(() => {
        const isShortcutApp = appid !== null && isShortcut(appid);
        console.log("[shortcut-news] card appid:", appid, "is shortcut:", isShortcutApp);

        if (appid === null || !isShortcutApp) {
            setMapping(null);
            setItems([]);
            setStatus("idle");
            return () => undefined;
        }

        let cancelled = false;
        setStatus("loading");

        void (async () => {
            const config = loadConfig();
            const resolved = await resolveShortcut({ appid, name: getAppName(appid) }, config, contextRef.current);
            if (cancelled) {
                return;
            }
            setMapping(resolved);
            if (!resolved) {
                setStatus("none");
                return;
            }
            const news = await fetchNews(resolved.steamAppId, config.language, 5);
            if (cancelled) {
                return;
            }
            setItems(news);
            setStatus(news.length > 0 ? "ready" : "none");
            console.log("[shortcut-news] card:", getAppName(appid), "->", resolved.steamAppId, "items:", news.length);
        })();

        return () => {
            cancelled = true;
        };
    }, [appid]);

    if (status !== "ready" || !mapping || items.length === 0) {
        return <></>;
    }

    return (
        <div
            style={{
                position: "fixed",
                right: "24px",
                bottom: "24px",
                width: "360px",
                maxHeight: "300px",
                display: "flex",
                flexDirection: "column",
                background: "rgba(23,26,33,0.96)",
                border: "1px solid rgba(255,255,255,0.12)",
                borderRadius: "8px",
                boxShadow: "0 8px 24px rgba(0,0,0,0.5)",
                color: "#b8b6b4",
                fontSize: "13px",
                zIndex: 2147483000,
                overflow: "hidden",
            }}
        >
            <div
                style={{
                    display: "flex",
                    alignItems: "center",
                    gap: "8px",
                    padding: "8px 10px",
                    borderBottom: collapsed ? "none" : "1px solid rgba(255,255,255,0.1)",
                }}
            >
                <div
                    style={{ flex: 1, minWidth: 0, color: "#ffffff", fontWeight: 600, cursor: "pointer" }}
                    onClick={() => setCollapsed((value) => !value)}
                    title={collapsed ? "Show news" : "Hide news"}
                >
                    News: {mapping.name}
                </div>
                <div style={{ cursor: "pointer", color: "#8f98a0" }} onClick={() => setCollapsed((value) => !value)}>
                    {collapsed ? "+" : "x"}
                </div>
            </div>

            {!collapsed && (
                <>
                    <div style={{ overflowY: "auto", padding: "4px 10px 8px" }}>
                        {items.slice(0, 3).map((item) => (
                            <div key={item.gid} style={{ padding: "6px 0", borderBottom: "1px solid rgba(255,255,255,0.06)" }}>
                                <div style={{ color: "#ffffff", lineHeight: 1.3 }}>{item.title}</div>
                                <div style={{ color: "#8f98a0", fontSize: "11px", marginTop: "2px" }}>
                                    {item.feedlabel} · {stripHtml(item.contents).slice(0, 90)}
                                </div>
                            </div>
                        ))}
                    </div>
                    <div style={{ display: "flex", gap: "8px", padding: "8px 10px", justifyContent: "flex-end" }}>
                        <DialogButton onClick={() => Navigation.Navigate("/shortcut-news")}>All news</DialogButton>
                    </div>
                </>
            )}
        </div>
    );
}
