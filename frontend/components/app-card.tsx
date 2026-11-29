import { DialogButton, Spinner } from "@steambrew/client";
import { useEffect, useState } from "react";
import { fetchNews } from "../core/api";
import type { ApiFailure } from "../core/errors";
import { debugLog, warn } from "../core/debug";
import { getAppName, isShortcut } from "../core/library";
import { openNewsPage } from "../core/navigation";
import { loadAchievementsFor, resolveShortcut, type AchievementView } from "../core/resolve";
import { currentAppId, subscribeToRoute } from "../core/router";
import type { Mapping, NewsItem } from "../core/steam";
import { failureText, STRINGS } from "../core/strings";
import {
    CARD_BACKGROUND_STRONG,
    CARD_BORDER,
    HEADING,
    MUTED,
    TEXT,
    cardStyle,
    errorStyle,
} from "../core/theme";
import { useConfig, useMapping } from "../core/use-store";
import { AchievementsStrip } from "./achievements-strip";
import { NewsRow } from "./news-row";

type CardStatus = "idle" | "resolving" | "loading" | "ready" | "no-news" | "no-match" | "error";

const FLOATING_COLLAPSED_KEY = "steam-shortcut-news.card-collapsed";
const NEWS_COUNT = 8;

function readCollapsed(): boolean {
    try {
        return localStorage.getItem(FLOATING_COLLAPSED_KEY) === "1";
    } catch {
        return false;
    }
}

function statusLine(color: string): { color: string; fontSize: string; lineHeight: number } {
    return { color, fontSize: "12px", lineHeight: 1.45 };
}

/**
 * News and achievements of the game that is open. Every state renders something:
 * loading, no Steam match, failed news, no news, ready. Achievements load in parallel
 * and are shown even when the news list is empty or failed.
 */
export function AppPageNewsCard(props: { inline?: boolean; hideAchievements?: boolean }): JSX.Element | null {
    const inline = props.inline === true;
    const hideAchievements = props.hideAchievements === true;
    const config = useConfig();
    const mappingTable = useMapping();

    const [appid, setAppid] = useState<number | null>(() => currentAppId());
    const [status, setStatus] = useState<CardStatus>("idle");
    const [mapping, setMapping] = useState<Mapping | null>(null);
    const [items, setItems] = useState<NewsItem[]>([]);
    const [newsError, setNewsError] = useState<ApiFailure | null>(null);
    const [view, setView] = useState<AchievementView | null>(null);
    const [achievementsLoading, setAchievementsLoading] = useState(false);
    const [expanded, setExpanded] = useState(false);
    const [collapsed, setCollapsed] = useState<boolean>(readCollapsed);
    const [refreshToken, setRefreshToken] = useState(0);

    useEffect(() => subscribeToRoute(setAppid), []);

    const storedMapping = appid !== null ? mappingTable[String(appid)] ?? null : null;
    const storedSteamAppId = storedMapping ? storedMapping.steamAppId : null;

    useEffect(() => {
        if (appid === null || !isShortcut(appid)) {
            setStatus("idle");
            setMapping(null);
            setItems([]);
            setNewsError(null);
            setView(null);
            setAchievementsLoading(false);
            return (): void => undefined;
        }

        let cancelled = false;
        const stored = mappingTable[String(appid)] ?? null;

        setItems([]);
        setNewsError(null);
        setView(null);

        if (!stored) {
            setMapping(null);
            setStatus("resolving");
            setAchievementsLoading(false);
            void (async () => {
                const resolved = await resolveShortcut({ appid, name: getAppName(appid) }, config);
                if (cancelled) {
                    return;
                }
                setMapping(resolved);
                if (resolved) {
                    setAchievementsLoading(true);
                    setStatus("loading");
                } else {
                    setStatus("no-match");
                    warn("no Steam match for", getAppName(appid));
                }
            })();
            return (): void => {
                cancelled = true;
            };
        }

        setMapping(stored);
        setStatus("loading");
        setAchievementsLoading(true);

        // Achievements do not wait for the news request: a slow or failed news call
        // must not hide progress.
        void loadAchievementsFor(stored.steamAppId, config, appid)
            .then((achievementView) => {
                if (cancelled) {
                    return;
                }
                setView(achievementView);
                setAchievementsLoading(false);
            })
            .catch((): void => {
                if (cancelled) {
                    return;
                }
                setAchievementsLoading(false);
            });

        void (async () => {
            const newsResult = await fetchNews(stored.steamAppId, config.language, NEWS_COUNT);
            if (cancelled) {
                return;
            }

            if (newsResult.error) {
                setNewsError(newsResult.error);
                setStatus("error");
            } else {
                setItems(newsResult.data);
                setStatus(newsResult.data.length > 0 ? "ready" : "no-news");
            }

            debugLog(
                "card:",
                getAppName(appid),
                "->",
                stored.steamAppId,
                "news:",
                newsResult.data ? newsResult.data.length : 0,
            );
        })();

        return (): void => {
            cancelled = true;
        };
    }, [appid, config, storedSteamAppId, refreshToken]);

    if (appid === null || !isShortcut(appid)) {
        return null;
    }

    const displayName = mapping ? mapping.name : getAppName(appid);
    const refresh = (): void => setRefreshToken((value) => value + 1);
    const toggleCollapsed = (): void => {
        const next = !collapsed;
        setCollapsed(next);
        try {
            localStorage.setItem(FLOATING_COLLAPSED_KEY, next ? "1" : "0");
        } catch {
            // storage is optional
        }
    };

    let body: JSX.Element;
    if (status === "resolving") {
        body = (
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <Spinner style={{ width: 16, height: 16 }} />
                <span style={statusLine(MUTED)}>Finding this game on Steam…</span>
            </div>
        );
    } else if (status === "no-match") {
        body = (
            <div>
                <div style={{ color: HEADING, fontSize: "14px", fontWeight: 600 }}>Not linked to Steam</div>
                <div style={{ ...statusLine(MUTED), marginTop: 4 }}>
                    {config.autoResolve
                        ? "Steam search did not find a confident match. Set the AppID by hand."
                        : "Automatic matching is off. Set the AppID by hand."}
                </div>
                <div style={{ display: "flex", gap: 8, marginTop: 10, flexWrap: "wrap" }}>
                    <DialogButton onClick={() => openNewsPage(appid)}>{STRINGS.setAppId}</DialogButton>
                    <DialogButton onClick={refresh}>{STRINGS.retry}</DialogButton>
                </div>
            </div>
        );
    } else if (status === "error") {
        body = (
            <div style={{ ...errorStyle, display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                <span style={{ flex: 1, minWidth: "160px", ...statusLine(TEXT) }}>{failureText(newsError)}</span>
                <DialogButton onClick={refresh}>{STRINGS.retry}</DialogButton>
            </div>
        );
    } else if (status === "no-news") {
        body = <div style={statusLine(MUTED)}>{STRINGS.noNews}</div>;
    } else if (status === "ready") {
        const shown = expanded ? items : items.slice(0, 3);
        body = (
            <div>
                <div>
                    {shown.map((item) => (
                        <NewsRow key={item.gid || item.url} item={item} big={inline} />
                    ))}
                </div>
                <div style={{ display: "flex", gap: 8, justifyContent: "flex-end", marginTop: 10, flexWrap: "wrap" }}>
                    {items.length > 3 ? (
                        <DialogButton onClick={() => setExpanded((value) => !value)}>
                            {expanded ? STRINGS.less : STRINGS.more}
                        </DialogButton>
                    ) : null}
                </div>
            </div>
        );
    } else {
        body = (
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <Spinner style={{ width: 16, height: 16 }} />
                <span style={statusLine(MUTED)}>Loading news…</span>
            </div>
        );
    }

    const showContent = inline || !collapsed;
    const showAchievements = mapping !== null && status !== "resolving" && status !== "no-match";

    const content = (
        <>
            <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                <div style={{ flex: 1, minWidth: 0, color: HEADING, fontSize: "18px", fontWeight: 600 }}>
                    {status === "no-match" ? "No Steam match: " + displayName : "News: " + displayName}
                </div>
                {!inline ? (
                    <div style={{ cursor: "pointer", color: MUTED, padding: "0 4px" }} onClick={toggleCollapsed}>
                        {collapsed ? "+" : "x"}
                    </div>
                ) : null}
            </div>

            {showContent ? (
                <>
                    <div style={{ marginTop: 8 }}>{body}</div>

                    {status === "ready" || status === "no-news" || status === "error" ? (
                        <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 6 }}>
                            <DialogButton onClick={() => openNewsPage(appid)}>{STRINGS.allNews}</DialogButton>
                        </div>
                    ) : null}

                    {showAchievements && (!inline || !hideAchievements) ? (
                        <AchievementsStrip
                            view={view}
                            loading={achievementsLoading}
                            showHidden={config.showHiddenAchievements}
                            onRefresh={refresh}
                        />
                    ) : null}
                </>
            ) : null}
        </>
    );

    if (inline) {
        return <div style={cardStyle}>{content}</div>;
    }

    return (
        <div
            style={{
                position: "fixed",
                right: "24px",
                bottom: "24px",
                width: "380px",
                maxHeight: "440px",
                overflowY: "auto",
                background: CARD_BACKGROUND_STRONG,
                border: CARD_BORDER,
                borderRadius: "8px",
                boxShadow: "0 8px 24px rgba(0,0,0,0.5)",
                color: TEXT,
                fontSize: "13px",
                zIndex: 2147483000,
                padding: "12px",
            }}
        >
            {content}
        </div>
    );
}
