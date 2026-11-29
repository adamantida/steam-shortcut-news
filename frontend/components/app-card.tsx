import { DialogButton, Focusable, Spinner } from "@steambrew/client";
import type { KeyboardEvent } from "react";
import { useEffect, useRef, useState } from "react";
import { clearApiCaches, fetchNews } from "../core/api";
import type { ApiFailure } from "../core/errors";
import { debugLog, warn } from "../core/debug";
import { getAppName, isShortcut } from "../core/library";
import { openNewsPage } from "../core/navigation";
import { loadAchievementsFor, resolveShortcut, type AchievementView } from "../core/resolve";
import { currentAppId, subscribeToRoute } from "../core/router";
import type { Mapping, NewsItem } from "../core/steam";
import {
    CARD_BACKGROUND_STRONG,
    CARD_BORDER,
    HEADING,
    MUTED,
    TEXT,
    cardStyle,
    errorStyle,
} from "../core/theme";
import { useUiStrings } from "../core/use-language";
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

function isActivationKey(event: KeyboardEvent): boolean {
    return event.key === "Enter" || event.key === " " || event.key === "Spacebar";
}

/**
 * News and achievements of the game that is open. Every state renders something:
 * loading, no Steam match, failed news, no news, ready. Achievements load in parallel
 * and are shown even when the news list is empty or failed.
 */
export function AppPageNewsCard(props: { inline?: boolean; hideAchievements?: boolean }): JSX.Element | null {
    const inline = props.inline === true;
    const hideAchievements = props.hideAchievements === true;
    const ui = useUiStrings();
    const config = useConfig();
    const mappingTable = useMapping();
    // #26: display-only config fields are read through this ref; effects depend on
    // the primitives that actually change a request.
    const configRef = useRef(config);
    configRef.current = config;

    const [appid, setAppid] = useState<number | null>(() => currentAppId());
    // #25: the AppID the status/mapping/items/error/view belong to.
    const [owner, setOwner] = useState<number | null>(null);
    const [status, setStatus] = useState<CardStatus>("idle");
    const [mapping, setMapping] = useState<Mapping | null>(null);
    const [items, setItems] = useState<NewsItem[]>([]);
    const [newsError, setNewsError] = useState<ApiFailure | null>(null);
    const [view, setView] = useState<AchievementView | null>(null);
    const [achievementsLoading, setAchievementsLoading] = useState(false);
    const [expanded, setExpanded] = useState(false);
    const [collapsed, setCollapsed] = useState<boolean>(readCollapsed);
    const [refreshToken, setRefreshToken] = useState(0);
    const [refreshNotice, setRefreshNotice] = useState<string | null>(null);

    useEffect(() => subscribeToRoute(setAppid), []);

    useEffect(() => {
        setRefreshNotice(null);
    }, [appid]);

    const storedMapping = appid !== null ? mappingTable[String(appid)] ?? null : null;
    const storedSteamAppId = storedMapping ? storedMapping.steamAppId : null;

    useEffect(() => {
        if (appid === null || !isShortcut(appid)) {
            setOwner(null);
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

        // Reset the previous game's data before claiming the new owner, so no
        // combination of state updates can show it under the new header.
        setItems([]);
        setNewsError(null);
        setView(null);
        setMapping(null);
        setAchievementsLoading(false);
        setOwner(appid);

        if (!stored) {
            setStatus("resolving");
            void (async () => {
                const resolved = await resolveShortcut({ appid, name: getAppName(appid) }, configRef.current);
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
        void loadAchievementsFor(stored.steamAppId, configRef.current, appid)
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
    }, [appid, storedSteamAppId, refreshToken, config.autoResolve, config.language, config.apiKey, config.readEmulatorStores]);

    if (appid === null || !isShortcut(appid)) {
        return null;
    }

    // #25: until the owner matches, render the loading shape rather than the data.
    const fresh = owner === appid;
    const currentMapping = fresh ? mapping : null;
    const currentStatus: CardStatus = fresh ? status : "loading";
    const currentItems = fresh ? items : [];
    const currentNewsError = fresh ? newsError : null;
    const currentView = fresh ? view : null;
    const achievementsBusy = !fresh || achievementsLoading;
    const displayName = (currentMapping ?? storedMapping)?.name ?? getAppName(appid);

    const refresh = async (): Promise<void> => {
        // #11: an explicit retry must bypass the positive and negative caches.
        const cleared = await clearApiCaches();
        setRefreshNotice(cleared ? null : ui.refreshFailedNotice);
        setRefreshToken((value) => value + 1);
    };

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
    if (currentStatus === "resolving") {
        body = (
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <Spinner style={{ width: 16, height: 16 }} />
                <span style={statusLine(MUTED)}>{ui.findingGame}</span>
            </div>
        );
    } else if (currentStatus === "no-match") {
        body = (
            <div>
                <div style={{ color: HEADING, fontSize: "14px", fontWeight: 600 }}>{ui.notLinkedTitle}</div>
                <div style={{ ...statusLine(MUTED), marginTop: 4 }}>
                    {config.autoResolve ? ui.noMatchAuto : ui.noMatchManual}
                </div>
                <div style={{ display: "flex", gap: 8, marginTop: 10, flexWrap: "wrap" }}>
                    <DialogButton onClick={() => openNewsPage(appid)}>{ui.setAppId}</DialogButton>
                    <DialogButton onClick={refresh}>{ui.retry}</DialogButton>
                </div>
            </div>
        );
    } else if (currentStatus === "error") {
        body = (
            <div style={{ ...errorStyle, display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                <span style={{ flex: 1, minWidth: "160px", ...statusLine(TEXT) }}>
                    {ui.failureText(currentNewsError)}
                </span>
                <DialogButton onClick={refresh}>{ui.retry}</DialogButton>
            </div>
        );
    } else if (currentStatus === "no-news") {
        body = <div style={statusLine(MUTED)}>{ui.noNews}</div>;
    } else if (currentStatus === "ready") {
        const shown = expanded ? currentItems : currentItems.slice(0, 3);
        body = (
            <div>
                <div>
                    {shown.map((item) => (
                        <NewsRow key={item.gid || item.url} item={item} big={inline} />
                    ))}
                </div>
                <div style={{ display: "flex", gap: 8, justifyContent: "flex-end", marginTop: 10, flexWrap: "wrap" }}>
                    {currentItems.length > 3 ? (
                        <DialogButton onClick={() => setExpanded((value) => !value)}>
                            {expanded ? ui.less : ui.more}
                        </DialogButton>
                    ) : null}
                </div>
            </div>
        );
    } else {
        body = (
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <Spinner style={{ width: 16, height: 16 }} />
                <span style={statusLine(MUTED)}>{ui.loadingNews}</span>
            </div>
        );
    }

    const showContent = inline || !collapsed;
    const showAchievements = currentMapping !== null && currentStatus !== "resolving" && currentStatus !== "no-match";

    const content = (
        <>
            <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                <div style={{ flex: 1, minWidth: 0, color: HEADING, fontSize: "18px", fontWeight: 600 }}>
                    {currentStatus === "no-match" ? ui.cardNoMatchTitle(displayName) : ui.cardNewsTitle(displayName)}
                </div>
                {!inline ? (
                    <Focusable
                        role="button"
                        aria-expanded={!collapsed}
                        aria-label={collapsed ? ui.expandCard : ui.collapseCard}
                        onActivate={toggleCollapsed}
                        onClick={toggleCollapsed}
                        onKeyDown={(event: KeyboardEvent<HTMLDivElement>) => {
                            if (isActivationKey(event)) {
                                event.preventDefault();
                                toggleCollapsed();
                            }
                        }}
                        style={{ cursor: "pointer", color: MUTED, padding: "0 4px" }}
                    >
                        {collapsed ? "+" : "x"}
                    </Focusable>
                ) : null}
            </div>

            {showContent ? (
                <>
                    {refreshNotice ? (
                        <div style={{ ...statusLine(MUTED), marginTop: 6 }}>{refreshNotice}</div>
                    ) : null}

                    <div style={{ marginTop: 8 }}>{body}</div>

                    {currentStatus === "ready" || currentStatus === "no-news" || currentStatus === "error" ? (
                        <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 6 }}>
                            <DialogButton onClick={() => openNewsPage(appid)}>{ui.allNews}</DialogButton>
                        </div>
                    ) : null}

                    {showAchievements && (!inline || !hideAchievements) ? (
                        <AchievementsStrip
                            view={currentView}
                            loading={achievementsBusy}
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
