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

function currentAppId(): number | null {
    const manager = (window as unknown as { MainWindowBrowserManager?: BrowserManager }).MainWindowBrowserManager;
    const path = manager?.m_lastLocation?.pathname ?? "";
    const match = path.match(APP_ROUTE);
    return match ? Number(match[1]) : null;
}

function describeNode(element: Element, depth: number): string {
    const className = (element.getAttribute("class") || "")
        .split(/\s+/)
        .filter(Boolean)
        .slice(0, 3)
        .join(".");
    const text = (element.textContent || "").trim().replace(/\s+/g, " ").slice(0, 40);
    return `${"  ".repeat(depth)}${element.tagName.toLowerCase()}${className ? `.${className}` : ""} :: ${text}`;
}

/**
 * Diagnostic: prints the shape of the app page so the news block can be placed inside it
 * instead of floating above it. Runs once per shortcut page.
 */
function dumpAppPageDom(): void {
    try {
        const styles = findModule((module: Record<string, unknown>) => typeof module?.TopCapsule === "string");
        const capsuleClass = styles?.TopCapsule as string | undefined;
        if (!capsuleClass) {
            console.log("[shortcut-news] dump: TopCapsule class not found");
            return;
        }

        const anchor = document.querySelector(`div.${capsuleClass}`);
        if (!anchor) {
            console.log("[shortcut-news] dump: capsule element not found for", capsuleClass);
            return;
        }

        let root: Element = anchor;
        for (let level = 0; level < 2 && root.parentElement; level += 1) {
            root = root.parentElement;
        }

        const lines: string[] = [];
        const walk = (element: Element, depth: number): void => {
            if (lines.length >= 30 || depth > 2) {
                return;
            }
            lines.push(describeNode(element, depth));
            for (const child of Array.from(element.children)) {
                walk(child, depth + 1);
            }
        };
        walk(root, 0);

        console.log("[shortcut-news] dom dump:\n" + lines.join("\n"));
    } catch (error) {
        console.log("[shortcut-news] dump failed", String(error));
    }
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
    const dumpedRef = useRef<Set<number>>(new Set());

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
            try {
                const browser = manager.m_browser as unknown as Record<string, unknown>;
                const popup = browser.m_popup as { document?: Document } | undefined;
                console.log(
                    "[shortcut-news] router listener attached, appid:",
                    currentAppId(),
                    "browser keys:",
                    Object.keys(browser).join(",") || "(none)",
                    "m_popup:",
                    popup ? "present" : "absent",
                    "same document:",
                    popup?.document ? popup.document === document : "n/a",
                );
            } catch (error) {
                console.log("[shortcut-news] router listener attached, key dump failed", String(error));
            }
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

        if (!dumpedRef.current.has(appid)) {
            dumpedRef.current.add(appid);
            setTimeout(dumpAppPageDom, 1500);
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
