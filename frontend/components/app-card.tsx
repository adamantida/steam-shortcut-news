import { Navigation } from "@steambrew/client";
import { useEffect, useRef, useState } from "react";
import { fetchContext, fetchNews } from "../core/api";
import { debugLog, warn } from "../core/debug";
import { getAppName, isShortcut } from "../core/library";
import { loadAchievementsFor, resolveShortcut, type AchievementView } from "../core/resolve";
import { currentAppId, subscribeToRoute } from "../core/router";
import type { Context, Mapping, NewsItem } from "../core/steam";
import { loadConfig } from "../core/store";
import { actionStyle, CARD_BACKGROUND, CARD_BORDER, HEADING, MUTED } from "../core/theme";
import { AchievementsStrip } from "./achievements-strip";
import { NewsRow } from "./news-row";

type Status = "idle" | "loading" | "ready" | "none";

const FLOATING_COLLAPSED_KEY = "steam-shortcut-news.card-collapsed";

/**
 * News of the game that is open. `inline` renders the block that sits in the page,
 * the default renders the floating card used when the page has no placeholder.
 */
export function AppPageNewsCard({ inline = false }: { inline?: boolean }): JSX.Element {
    const [appid, setAppid] = useState<number | null>(() => currentAppId());
    const [mapping, setMapping] = useState<Mapping | null>(null);
    const [items, setItems] = useState<NewsItem[]>([]);
    const [status, setStatus] = useState<Status>("idle");
    const [expanded, setExpanded] = useState(false);
    const [collapsed, setCollapsed] = useState(() => {
        try {
            return localStorage.getItem(FLOATING_COLLAPSED_KEY) === "1";
        } catch {
            return false;
        }
    });
    const [achievementView, setAchievementView] = useState<AchievementView | null>(null);
    const contextRef = useRef<Context | null>(null);

    useEffect(() => {
        void fetchContext().then((value) => {
            contextRef.current = value;
        });
    }, []);

    useEffect(() => subscribeToRoute(setAppid), []);

    useEffect(() => {
        if (appid === null || !isShortcut(appid)) {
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
                warn("no Steam match for", getAppName(appid));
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

            debugLog(
                "card:",
                getAppName(appid),
                "->",
                resolved.steamAppId,
                "news:",
                news.length,
                "achievements:",
                view.achievements.length,
            );
        })();

        return () => {
            cancelled = true;
        };
    }, [appid]);

    if (status !== "ready" || !mapping || items.length === 0) {
        return <></>;
    }

    const shown = expanded ? items : items.slice(0, 3);

    const content = (
        <>
            <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
                <div style={{ flex: 1, minWidth: 0, color: HEADING, fontSize: "18px", fontWeight: 600 }}>
                    News: {mapping.name}
                </div>
                {!inline && (
                    <div
                        style={{ cursor: "pointer", color: MUTED }}
                        onClick={() => {
                            const next = !collapsed;
                            setCollapsed(next);
                            try {
                                localStorage.setItem(FLOATING_COLLAPSED_KEY, next ? "1" : "0");
                            } catch {
                                // storage is optional
                            }
                        }}
                    >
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
                style={{
                    background: CARD_BACKGROUND,
                    border: CARD_BORDER,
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
