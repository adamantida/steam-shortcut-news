import { Navigation } from "@steambrew/client";
import React, { useEffect, useRef, useState } from "react";
import { fetchContext, fetchNews } from "./api";
import { getAppName, isShortcut } from "./library";
import { loadAchievementsFor, resolveShortcut, type AchievementView } from "./resolve";
import { firstImage, stripHtml, type Context, type Mapping, type NewsItem } from "./steam";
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

const actionStyle: React.CSSProperties = {
    padding: "6px 16px",
    background: "rgba(102,192,244,0.15)",
    border: "1px solid rgba(102,192,244,0.4)",
    borderRadius: "4px",
    color: "#66c0f4",
    cursor: "pointer",
    fontSize: "13px",
    whiteSpace: "nowrap",
};

function NewsRow({ item, big }: { item: NewsItem; big: boolean }): JSX.Element {
    const image = firstImage(item.contents);
    const body = stripHtml(item.contents).slice(0, big ? 220 : 160);

    return (
        <div
            onClick={() => openExternal(item.url)}
            style={{
                display: "flex",
                gap: "14px",
                padding: "12px 0",
                borderTop: "1px solid rgba(255,255,255,0.07)",
                cursor: "pointer",
            }}
        >
            {big && image && (
                <img
                    src={image}
                    alt=""
                    style={{
                        width: "180px",
                        height: "101px",
                        objectFit: "cover",
                        borderRadius: "6px",
                        flexShrink: 0,
                        background: "#111",
                    }}
                />
            )}
            <div style={{ minWidth: 0, display: "flex", flexDirection: "column", gap: "4px" }}>
                <div style={{ color: "#ffffff", fontSize: big ? "16px" : "14px", fontWeight: 600, lineHeight: 1.3 }}>
                    {item.title}
                </div>
                <div style={{ color: "#8f98a0", fontSize: "12px" }}>
                    {item.feedlabel} · {formatDate(item.date)}
                </div>
                <div style={{ color: "#b8b6b4", fontSize: big ? "13px" : "12px", lineHeight: 1.45 }}>{body}</div>
            </div>
        </div>
    );
}

function AchievementsStrip({ view }: { view: AchievementView }): JSX.Element {
    const total = view.achievements.length;
    const unlocked = view.achievements.filter((item) => item.unlocked).length;
    const percent = total > 0 ? Math.round((unlocked / total) * 100) : 0;

    return (
        <div style={{ marginTop: "14px", paddingTop: "14px", borderTop: "1px solid rgba(255,255,255,0.07)" }}>
            <div style={{ display: "flex", alignItems: "baseline", gap: "10px", marginBottom: "8px" }}>
                <span style={{ color: "#ffffff", fontSize: "16px", fontWeight: 600 }}>Achievements</span>
                <span style={{ color: "#8f98a0", fontSize: "12px" }}>
                    {view.hasApiKey ? `${unlocked} of ${total} unlocked${view.owned ? "" : " · game not in your library"}` : "add a Steam Web API key to see these"}
                </span>
            </div>

            {view.hasApiKey && total > 0 && (
                <>
                    <div
                        style={{
                            height: "4px",
                            borderRadius: "2px",
                            background: "rgba(255,255,255,0.12)",
                            marginBottom: "10px",
                            overflow: "hidden",
                        }}
                    >
                        <div style={{ width: `${percent}%`, height: "100%", background: "#66c0f4" }} />
                    </div>
                    <div style={{ display: "flex", flexWrap: "wrap", gap: "6px" }}>
                        {view.achievements.slice(0, 14).map((achievement) => {
                            const source = achievement.unlocked ? achievement.icon : achievement.icongray;
                            if (!source) {
                                return null;
                            }
                            return (
                                <img
                                    key={achievement.apiname}
                                    src={source}
                                    alt=""
                                    title={`${achievement.displayName}${
                                        achievement.globalPercent !== undefined
                                            ? ` · ${achievement.globalPercent.toFixed(1)}%`
                                            : ""
                                    }`}
                                    style={{
                                        width: "40px",
                                        height: "40px",
                                        borderRadius: "4px",
                                        background: "rgba(0,0,0,0.3)",
                                    }}
                                />
                            );
                        })}
                    </div>
                </>
            )}
        </div>
    );
}

/** Recent news of the game, inline on its page or as a floating card. */
export function AppPageNewsCard({ inline = false }: { inline?: boolean }): JSX.Element {
    const [appid, setAppid] = useState<number | null>(() => currentAppId());
    const [mapping, setMapping] = useState<Mapping | null>(null);
    const [items, setItems] = useState<NewsItem[]>([]);
    const [status, setStatus] = useState<Status>("idle");
    const [expanded, setExpanded] = useState(false);
    const [collapsed, setCollapsed] = useState(false);
    const [achievementView, setAchievementView] = useState<AchievementView | null>(null);
    const contextRef = useRef<Context | null>(null);
    const boxRef = useRef<HTMLDivElement | null>(null);

    useEffect(() => {
        void fetchContext().then((value) => {
            contextRef.current = value;
        });
    }, []);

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
            setAchievementView(null);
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

            const view = await loadAchievementsFor(resolved.steamAppId, config, contextRef.current);
            if (cancelled) {
                return;
            }
            setAchievementView(view);

            console.log(
                "[shortcut-news] card:",
                getAppName(appid),
                "->",
                resolved.steamAppId,
                "items:",
                news.length,
                "achievements:",
                view.achievements.length,
            );
        })();

        return () => {
            cancelled = true;
        };
    }, [appid]);

    useEffect(() => {
        if (status !== "ready") {
            return () => undefined;
        }
        const timer = setTimeout(() => {
            const element = boxRef.current;
            const rect = element?.getBoundingClientRect();
            console.log(
                "[shortcut-news] card diag",
                inline ? "inline" : "floating",
                JSON.stringify({
                    connected: element?.isConnected ?? false,
                    rect: rect
                        ? { x: Math.round(rect.x), y: Math.round(rect.y), w: Math.round(rect.width), h: Math.round(rect.height) }
                        : null,
                }),
            );
        }, 600);
        return () => clearTimeout(timer);
    }, [status, inline]);

    if (status !== "ready" || !mapping || items.length === 0) {
        return <></>;
    }

    const shown = expanded ? items : items.slice(0, 3);

    const content = (
        <>
            <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
                <div style={{ flex: 1, minWidth: 0, color: "#ffffff", fontSize: "18px", fontWeight: 600 }}>
                    News: {mapping.name}
                </div>
                {!inline && (
                    <div style={{ cursor: "pointer", color: "#8f98a0" }} onClick={() => setCollapsed((value) => !value)}>
                        {collapsed ? "+" : "x"}
                    </div>
                )}
            </div>

            {!collapsed && (
                <>
                    <div>
                        {shown.map((item) => (
                            <NewsRow key={item.gid} item={item} big={inline} />
                        ))}
                    </div>

                    <div style={{ display: "flex", gap: "8px", justifyContent: "flex-end", marginTop: "10px" }}>
                        {items.length > 3 && (
                            <div style={actionStyle} onClick={() => setExpanded((value) => !value)}>
                                {expanded ? "Less" : "More"}
                            </div>
                        )}
                        <div style={actionStyle} onClick={() => Navigation.Navigate("/shortcut-news")}>
                            All news
                        </div>
                    </div>

                    {inline && achievementView && <AchievementsStrip view={achievementView} />}
                </>
            )}
        </>
    );

    if (inline) {
        return (
            <div
                ref={boxRef}
                style={{
                    background: "rgba(0,0,0,0.2)",
                    border: "1px solid rgba(255,255,255,0.08)",
                    borderRadius: "8px",
                    padding: "16px 18px",
                    color: "#b8b6b4",
                    fontSize: "14px",
                }}
            >
                {content}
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
                width: "380px",
                maxHeight: "340px",
                overflowY: "auto",
                background: "rgba(23,26,33,0.96)",
                border: "1px solid rgba(255,255,255,0.12)",
                borderRadius: "8px",
                boxShadow: "0 8px 24px rgba(0,0,0,0.5)",
                color: "#b8b6b4",
                fontSize: "13px",
                zIndex: 2147483000,
                padding: "12px",
            }}
        >
            {content}
        </div>
    );
}

export function dumpAppPageDom(doc: Document): void {
    try {
        const flags = ["TopCapsule", "AppDetailsPageContent", "AppDetailsContent", "AppPage"];
        const found = flags.filter((key) => {
            try {
                return !!doc.querySelector(`[class*="${key}"]`);
            } catch {
                return false;
            }
        });
        console.log(
            "[shortcut-news] dump: document",
            doc === (window as unknown as { document?: Document }).document ? "main" : "library",
            "body children:",
            doc.body?.childElementCount ?? -1,
            "markers:",
            found.join(",") || "none",
        );
    } catch (error) {
        console.log("[shortcut-news] dump failed", String(error));
    }
}
