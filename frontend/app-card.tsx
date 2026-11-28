import { DialogButton, findModule, Navigation } from "@steambrew/client";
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

export function currentAppId(): number | null {
    const manager = (window as unknown as { MainWindowBrowserManager?: BrowserManager }).MainWindowBrowserManager;
    const path = manager?.m_lastLocation?.pathname ?? "";
    const match = path.match(APP_ROUTE);
    return match ? Number(match[1]) : null;
}

function formatDate(unixSeconds: number): string {
    try {
        return new Date(unixSeconds * 1000).toLocaleDateString();
    } catch {
        return "";
    }
}

function openExternal(url: string): void {
    try {
        const client = (window as unknown as { SteamClient?: any }).SteamClient;
        if (client?.System?.OpenInSystemBrowser) {
            client.System.OpenInSystemBrowser(url);
            return;
        }
    } catch {
        // fall back to a browser tab
    }
    window.open(url, "_blank");
}

/** Renders the recent posts of a game: inline on the page, or as a floating card. */
export function AppPageNewsCard({ inline = false }: { inline?: boolean }): JSX.Element {
    const [appid, setAppid] = useState<number | null>(() => currentAppId());
    const [mapping, setMapping] = useState<Mapping | null>(null);
    const [items, setItems] = useState<NewsItem[]>([]);
    const [status, setStatus] = useState<Status>("idle");
    const [expanded, setExpanded] = useState(false);
    const [collapsed, setCollapsed] = useState(false);
    const contextRef = useRef<Context | null>(null);
    const boxRef = useRef<HTMLDivElement | null>(null);

    useEffect(() => {
        void fetchContext().then((value) => {
            contextRef.current = value;
        });
    }, []);

    // Follow the Steam router, the card belongs to the game page that is open.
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

    // Measure the card once it is on screen, this is how mounting problems get caught.
    useEffect(() => {
        if (status !== "ready") {
            return () => undefined;
        }
        const timer = setTimeout(() => {
            const element = boxRef.current;
            const rect = element?.getBoundingClientRect();
            const style = element ? getComputedStyle(element) : null;
            console.log(
                "[shortcut-news] card diag",
                inline ? "inline" : "floating",
                JSON.stringify({
                    connected: element?.isConnected ?? false,
                    rect: rect
                        ? { x: Math.round(rect.x), y: Math.round(rect.y), w: Math.round(rect.width), h: Math.round(rect.height) }
                        : null,
                    display: style?.display ?? "",
                    visibility: style?.visibility ?? "",
                    opacity: style?.opacity ?? "",
                }),
            );
        }, 600);
        return () => clearTimeout(timer);
    }, [status, inline]);

    if (status !== "ready" || !mapping || items.length === 0) {
        return <></>;
    }

    const visibleItems = expanded ? items : items.slice(0, inline ? 3 : 3);

    const header = (
        <div style={{ display: "flex", alignItems: "center", gap: "8px", marginBottom: "8px" }}>
            <div style={{ flex: 1, minWidth: 0, color: "#ffffff", fontWeight: 600 }}>
                News: {mapping.name}
            </div>
            {!inline && (
                <div style={{ cursor: "pointer", color: "#8f98a0" }} onClick={() => setCollapsed((value) => !value)}>
                    {collapsed ? "+" : "x"}
                </div>
            )}
        </div>
    );

    const list = (
        <div style={{ display: "flex", flexDirection: "column" }}>
            {visibleItems.map((item) => (
                <div
                    key={item.gid}
                    onClick={() => openExternal(item.url)}
                    style={{
                        cursor: "pointer",
                        padding: "8px 0",
                        borderTop: "1px solid rgba(255,255,255,0.07)",
                    }}
                >
                    <div style={{ color: "#ffffff", lineHeight: 1.3 }}>{item.title}</div>
                    <div style={{ color: "#8f98a0", fontSize: "11px", marginTop: "2px" }}>
                        {item.feedlabel} · {formatDate(item.date)}
                    </div>
                    <div style={{ color: "#b8b6b4", fontSize: "12px", marginTop: "3px", lineHeight: 1.4 }}>
                        {stripHtml(item.contents).slice(0, 180)}
                    </div>
                </div>
            ))}
        </div>
    );

    const footer = (
        <div style={{ display: "flex", gap: "8px", justifyContent: "flex-end", marginTop: "8px" }}>
            {items.length > 3 && (
                <DialogButton onClick={() => setExpanded((value) => !value)}>{expanded ? "Less" : "More"}</DialogButton>
            )}
            <DialogButton onClick={() => Navigation.Navigate("/shortcut-news")}>All news</DialogButton>
        </div>
    );

    if (inline) {
        return (
            <div
                ref={boxRef}
                style={{
                    background: "rgba(0,0,0,0.2)",
                    border: "1px solid rgba(255,255,255,0.1)",
                    borderRadius: "8px",
                    padding: "12px",
                    marginBottom: "16px",
                    color: "#b8b6b4",
                    fontSize: "13px",
                }}
            >
                {header}
                {list}
                {footer}
            </div>
        );
    }

    return (
        <div
            ref={boxRef}
            style={{
                position: "fixed",
                right: "24px",
                bottom: "24px",
                width: "360px",
                maxHeight: "320px",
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
                padding: "10px",
            }}
        >
            {header}
            {!collapsed && (
                <>
                    {list}
                    {footer}
                </>
            )}
        </div>
    );
}

/**
 * Diagnostics: prints the app page shape so the inline placement can be refined.
 * Only runs when the debug flag is on.
 */
export function dumpAppPageDom(doc: Document): void {
    try {
        const styles = findModule((module: Record<string, unknown>) => typeof module?.TopCapsule === "string");
        const capsuleClass = styles?.TopCapsule as string | undefined;
        const capsule = capsuleClass ? doc.querySelector(`div.${capsuleClass}`) : null;
        console.log(
            "[shortcut-news] dump: document",
            doc === (window as unknown as { document?: Document }).document ? "main" : "library",
            "title:",
            doc.title,
            "body children:",
            doc.body?.childElementCount ?? -1,
            "capsule:",
            capsule ? `found (${capsuleClass})` : `missing (${capsuleClass ?? "no class"})`,
        );
    } catch (error) {
        console.log("[shortcut-news] dump failed", String(error));
    }
}
