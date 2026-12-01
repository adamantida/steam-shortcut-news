import { DialogButton, Focusable, Spinner } from "@steambrew/client";
import type { CSSProperties, KeyboardEvent } from "react";
import { useEffect, useRef, useState } from "react";
import { clearApiCaches, fetchNews } from "../core/api";
import type { ApiFailure } from "../core/errors";
import { debugLog, warn } from "../core/debug";
import { getAppName, isShortcut } from "../core/library";
import { openNewsPage } from "../core/navigation";
import { loadAchievementsFor, resolveShortcut, type AchievementView } from "../core/resolve";
import { currentAppId, subscribeToRoute } from "../core/router";
import { steamHeaderImage, type Mapping, type NewsItem } from "../core/steam";
import { stillOn } from "../core/ui-guards";
import {
    ACCENT,
    DANGER,
    FONT_FAMILY,
    HEADING,
    LAYER,
    MUTED,
    RADIUS_CARD,
    RADIUS_ICON,
    SHADOW_SOFT,
    SPACE,
    TEXT,
    TYPE,
} from "../core/theme";
import { useUiStrings } from "../core/use-language";
import { useConfig, useMapping } from "../core/use-store";
import { AchievementsStrip } from "./achievements-strip";
import { NewsRow } from "./news-row";

type CardStatus = "idle" | "resolving" | "loading" | "ready" | "no-news" | "no-match" | "error";

const FLOATING_COLLAPSED_KEY = "steam-shortcut-news.card-collapsed";
const NEWS_COUNT = 8;

/** A single inset notice inside the card: neutral by default, tinted red for failures. */
const insetCardStyle: CSSProperties = {
    display: "flex",
    flexDirection: "column",
    gap: SPACE.xs,
    padding: SPACE.md,
    borderRadius: RADIUS_ICON,
};

const insetRowStyle: CSSProperties = {
    display: "flex",
    alignItems: "center",
    gap: SPACE.sm,
    flexWrap: "wrap",
    padding: SPACE.md,
    borderRadius: RADIUS_ICON,
};

/** A small warning glyph drawn inline so no Steam icon lookup can fail at runtime. */
function StatusGlyph(props: { color: string }): JSX.Element {
    return (
        <svg
            width="18"
            height="18"
            viewBox="0 0 24 24"
            fill="none"
            aria-hidden="true"
            focusable="false"
            style={{ flexShrink: 0, color: props.color }}
        >
            <circle cx="12" cy="12" r="9" stroke="currentColor" strokeWidth="1.6" />
            <path d="M12 7.4v6" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
            <circle cx="12" cy="16.6" r="1.1" fill="currentColor" />
        </svg>
    );
}

/** Three shimmer rows while the first news request is in flight. */
function NewsSkeleton(): JSX.Element {
    return (
        <div style={{ display: "flex", flexDirection: "column", gap: SPACE.sm }}>
            {[0, 1, 2].map((row) => (
                <div key={row} style={{ display: "flex", gap: SPACE.md, alignItems: "center", padding: "10px 10px" }}>
                    <div
                        className="scn-skeleton"
                        style={{ width: 96, height: 54, flexShrink: 0, borderRadius: RADIUS_ICON }}
                    />
                    <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 6 }}>
                        <div className="scn-skeleton" style={{ height: 10, width: "72%" }} />
                        <div className="scn-skeleton" style={{ height: 8, width: "42%" }} />
                        <div className="scn-skeleton" style={{ height: 8, width: "88%" }} />
                    </div>
                </div>
            ))}
        </div>
    );
}

function readCollapsed(): boolean {
    try {
        return localStorage.getItem(FLOATING_COLLAPSED_KEY) === "1";
    } catch {
        return false;
    }
}

function statusLine(color: string): { color: string; fontSize: number; lineHeight: number } {
    return { color, fontSize: TYPE.body, lineHeight: 1.45 };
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
    // Text-only news posts still get a thumbnail: the game's own header art.
    const newsFallbackImage = steamHeaderImage((currentMapping ?? storedMapping)?.steamAppId ?? null);

    const refresh = async (): Promise<void> => {
        // #11: an explicit retry must bypass the positive and negative caches.
        const runAppid = appid;
        const cleared = await clearApiCaches();
        // The card can outlive the route: do not answer for a game that is gone.
        if (!stillOn(runAppid, currentAppId())) {
            return;
        }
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
            <div style={{ display: "flex", alignItems: "center", gap: SPACE.sm }}>
                <Spinner style={{ width: 16, height: 16 }} />
                <span style={statusLine(MUTED)}>{ui.findingGame}</span>
            </div>
        );
    } else if (currentStatus === "no-match") {
        body = (
            <div className="scn-card" style={insetCardStyle}>
                <div style={{ display: "flex", alignItems: "center", gap: SPACE.sm }}>
                    <StatusGlyph color={MUTED} />
                    <div style={{ color: HEADING, fontSize: TYPE.title, fontWeight: 600 }}>{ui.notLinkedTitle}</div>
                </div>
                <div style={{ ...statusLine(MUTED), marginTop: SPACE.xs }}>
                    {config.autoResolve ? ui.noMatchAuto : ui.noMatchManual}
                </div>
                <div style={{ display: "flex", gap: SPACE.sm, marginTop: SPACE.sm, flexWrap: "wrap" }}>
                    <DialogButton className="scn-button" onClick={() => openNewsPage(appid)}>
                        {ui.setAppId}
                    </DialogButton>
                    <DialogButton className="scn-button" onClick={refresh}>
                        {ui.retry}
                    </DialogButton>
                </div>
            </div>
        );
    } else if (currentStatus === "error") {
        body = (
            <div
                className="scn-card"
                style={{ ...insetRowStyle, border: "1px solid " + DANGER + "59", background: DANGER + "14" }}
            >
                <StatusGlyph color={DANGER} />
                <span style={{ flex: 1, minWidth: 160, ...statusLine(TEXT) }}>
                    {ui.failureText(currentNewsError)}
                </span>
                <DialogButton className="scn-button" onClick={refresh}>
                    {ui.retry}
                </DialogButton>
            </div>
        );
    } else if (currentStatus === "no-news") {
        body = (
            <div className="scn-card" style={insetRowStyle}>
                <StatusGlyph color={MUTED} />
                <span style={{ flex: 1, minWidth: 160, ...statusLine(MUTED) }}>{ui.noNews}</span>
                <DialogButton className="scn-button" onClick={refresh}>
                    {ui.retry}
                </DialogButton>
            </div>
        );
    } else if (currentStatus === "ready") {
        const shown = expanded ? currentItems : currentItems.slice(0, 3);
        body = (
            <div>
                <div>
                    {shown.map((item) => (
                        <NewsRow
                            key={item.gid || item.url}
                            item={item}
                            big={inline}
                            fallbackImage={newsFallbackImage}
                        />
                    ))}
                </div>
                <div style={{ display: "flex", gap: SPACE.sm, justifyContent: "flex-end", marginTop: SPACE.sm, flexWrap: "wrap" }}>
                    {currentItems.length > 3 ? (
                        <DialogButton className="scn-button" onClick={() => setExpanded((value) => !value)}>
                            {expanded ? ui.less : ui.more}
                        </DialogButton>
                    ) : null}
                </div>
            </div>
        );
    } else {
        body = <NewsSkeleton />;
    }

    const showContent = inline || !collapsed;
    const showAchievements = currentMapping !== null && currentStatus !== "resolving" && currentStatus !== "no-match";
    const feedSource = currentStatus === "ready" && currentItems.length > 0 ? currentItems[0].feedlabel : "";
    const canOpenPage = currentStatus === "ready" || currentStatus === "no-news" || currentStatus === "error";
    const title = currentStatus === "no-match" ? ui.cardNoMatchTitle(displayName) : ui.cardNewsTitle(displayName);

    const content = (
        <>
            <div style={{ display: "flex", alignItems: "center", gap: SPACE.sm, flexWrap: "wrap" }}>
                <div style={{ flex: 1, minWidth: 120, color: HEADING, fontSize: TYPE.section, fontWeight: 600, lineHeight: 1.25 }}>
                    {title}
                </div>
                {feedSource ? (
                    <span className="scn-chip scn-chip--accent" style={{ maxWidth: 180 }}>
                        <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                            {feedSource}
                        </span>
                    </span>
                ) : null}
                {canOpenPage ? (
                    <Focusable
                        role="link"
                        onActivate={() => openNewsPage(appid)}
                        onClick={() => openNewsPage(appid)}
                        onKeyDown={(event: KeyboardEvent<HTMLDivElement>) => {
                            if (isActivationKey(event)) {
                                event.preventDefault();
                                openNewsPage(appid);
                            }
                        }}
                        style={{ color: ACCENT, fontSize: TYPE.body, cursor: "pointer", whiteSpace: "nowrap" }}
                    >
                        {ui.openPage}
                    </Focusable>
                ) : null}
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
                        style={{ cursor: "pointer", color: MUTED, padding: "0 4px", fontSize: TYPE.bodyLarge }}
                    >
                        {collapsed ? "+" : "x"}
                    </Focusable>
                ) : null}
            </div>

            <div className="scn-divider" style={{ margin: SPACE.sm + "px 0" }} />

            {showContent ? (
                <>
                    {refreshNotice ? (
                        <div style={{ ...statusLine(MUTED), marginBottom: SPACE.xs }}>{refreshNotice}</div>
                    ) : null}

                    {body}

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
        return (
            <div
                className="scn-card scn-card--glass"
                style={{
                    padding: SPACE.lg,
                    borderRadius: RADIUS_CARD,
                    boxShadow: SHADOW_SOFT,
                    color: TEXT,
                    fontSize: TYPE.bodyLarge,
                    fontFamily: FONT_FAMILY,
                }}
            >
                {content}
            </div>
        );
    }

    return (
        <div
            className="scn-card scn-card--strong scn-scroll"
            style={{
                position: "fixed",
                right: "24px",
                bottom: "24px",
                width: "380px",
                maxHeight: "440px",
                overflowY: "auto",
                padding: SPACE.lg + 2,
                borderRadius: RADIUS_CARD,
                color: TEXT,
                fontSize: TYPE.bodyLarge,
                fontFamily: FONT_FAMILY,
                // A3-4: layer 2147482000, above Steam's page but under the toast
                // host and card (2147483647), so a toast is never painted over.
                zIndex: LAYER.floatingCard,
            }}
        >
            {content}
        </div>
    );
}
