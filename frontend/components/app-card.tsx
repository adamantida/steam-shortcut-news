import { DialogButton, Focusable, Spinner } from "@steambrew/client";
import type { CSSProperties, KeyboardEvent } from "react";
import { useEffect, useRef, useState } from "react";
import { clearApiCaches, fetchPatchNotes, fetchStoreNews } from "../core/api";
import type { ApiFailure } from "../core/errors";
import { debugLog, warn } from "../core/debug";
import { cardUpdates } from "../core/card-updates";
import { getAppName, getShortcutExe, isShortcut } from "../core/library";
import { openNewsPage, openUpdatesPage } from "../core/navigation";
import type { PatchNote } from "../core/rss";
import { loadAchievementsFor, resolveShortcut, type AchievementView } from "../core/resolve";
import { currentAppId, subscribeToRoute } from "../core/router";
import type { Mapping, NewsItem } from "../core/steam";
import { stillOn } from "../core/ui-guards";
import { latestBuildOf, versionState, type VersionRecord } from "../core/version";
import { readVersion } from "../core/version-watch";
import {
    ACCENT,
    BORDER,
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
    createActivationGuard,
    isActivationKey,
} from "../core/theme";
import { useUiStrings } from "../core/use-language";
import { useConfig, useMapping } from "../core/use-store";
import { AchievementsStrip } from "./achievements-strip";
import { NewsList } from "./news-list";
import { StatusGlyph } from "./status-glyph";

type CardStatus = "idle" | "resolving" | "loading" | "ready" | "no-news" | "no-match" | "error";
type CardTab = "news" | "updates";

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

/** Compact tab label for the card; the page uses the same .scn-tab classes. */
function cardTabStyle(active: boolean): CSSProperties {
    return {
        padding: "4px 10px",
        color: active ? HEADING : MUTED,
        fontSize: TYPE.body,
        fontWeight: active ? 600 : 400,
        cursor: "pointer",
    };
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
    // #99: the card mirrors the page's News/Updates tabs.
    const [tab, setTab] = useState<CardTab>("news");
    const [patchNotes, setPatchNotes] = useState<PatchNote[]>([]);
    const [patchNotesLoading, setPatchNotesLoading] = useState(false);
    const [patchNotesError, setPatchNotesError] = useState<ApiFailure | null>(null);
    const [patchNotesOwner, setPatchNotesOwner] = useState<number | null>(null);
    const patchNotesToken = useRef(0);
    // The saved "your version" record for this shortcut; the card shows the
    // same update banner and tab dot as the plugin page (#107).
    const [versionRecord, setVersionRecord] = useState<VersionRecord | null>(null);
    const [versionOwner, setVersionOwner] = useState<number | null>(null);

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
        setTab("news");
        setPatchNotes([]);
        setPatchNotesError(null);
        setPatchNotesLoading(false);
        patchNotesToken.current += 1;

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
        void loadAchievementsFor(stored.steamAppId, configRef.current, appid, getShortcutExe(appid))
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
            const newsResult = await fetchStoreNews(stored.steamAppId, config.language, NEWS_COUNT);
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

    // #99: SteamDB patch notes load lazily on the first Updates visit and on Refresh.
    // The page loads them eagerly for its tab badge; the card has no badge to keep.
    const patchTarget = owner === appid && mapping ? mapping.steamAppId : null;
    // Loaded eagerly, not on the first Updates visit: the tab dot must be right
    // before the tab is opened, exactly like the page's badge.
    useEffect(() => {
        if (patchTarget === null) {
            return;
        }
        patchNotesToken.current += 1;
        const token = patchNotesToken.current;
        setPatchNotes([]);
        setPatchNotesError(null);
        setPatchNotesLoading(true);
        setPatchNotesOwner(patchTarget);
        void (async () => {
            const result = await fetchPatchNotes(patchTarget);
            if (token !== patchNotesToken.current) {
                return;
            }
            setPatchNotesLoading(false);
            if (result.error) {
                setPatchNotesError(result.error);
                return;
            }
            setPatchNotes(result.data);
        })();
        return (): void => {
            patchNotesToken.current += 1;
        };
    }, [patchTarget, refreshToken]);

    useEffect(() => {
        if (appid === null || !isShortcut(appid)) {
            setVersionRecord(null);
            setVersionOwner(null);
            return (): void => undefined;
        }
        let cancelled = false;
        void readVersion(appid)
            .then((record) => {
                if (cancelled) {
                    return;
                }
                setVersionRecord(record);
                setVersionOwner(appid);
            })
            .catch(() => {
                if (cancelled) {
                    return;
                }
                setVersionRecord(null);
                setVersionOwner(appid);
            });
        return (): void => {
            cancelled = true;
        };
    }, [appid, refreshToken]);

    // A3-6: one gesture can arrive as onActivate, onClick and onKeyDown; each
    // control keeps its own guard so the two stay independent. Hooks must stay
    // above the early return, or a non-shortcut page changes the hook count.
    const openPageGuard = useRef(createActivationGuard());
    const collapseGuard = useRef(createActivationGuard());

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
    // #99: tabs only exist once the game is matched; a new game starts on News.
    const showTabs = currentMapping !== null && currentStatus !== "resolving" && currentStatus !== "no-match";
    const activeTab: CardTab = showTabs ? tab : "news";
    const displayName = (currentMapping ?? storedMapping)?.name ?? getAppName(appid);
    // Same decision as the page: a saved version older than the newest SteamDB
    // build means an update is available.
    const latestBuild = currentMapping && patchNotesOwner === currentMapping.steamAppId
        ? latestBuildOf(patchNotes)
        : null;
    const savedVersion = versionOwner === appid ? versionRecord : null;
    const hasUpdate = latestBuild !== null && versionState(savedVersion, latestBuild.buildId) === "update";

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

    const openPageOnce = (): void => {
        if (openPageGuard.current()) {
            if (activeTab === "updates") {
                openUpdatesPage(appid);
            } else {
                openNewsPage(appid);
            }
        }
    };
    const toggleCollapsedOnce = (): void => {
        if (collapseGuard.current()) {
            toggleCollapsed();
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
                <NewsList items={shown} kind="news" big={inline} emptyText={ui.noNews} />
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

    let updatesBody: JSX.Element;
    if (currentMapping === null) {
        updatesBody = <div style={statusLine(MUTED)}>{ui.versionManualNote}</div>;
    } else if (patchNotesLoading || patchNotesOwner !== currentMapping.steamAppId) {
        updatesBody = (
            <div style={{ display: "flex", alignItems: "center", gap: SPACE.sm }}>
                <Spinner style={{ width: 16, height: 16 }} />
                <span style={statusLine(MUTED)}>{ui.loadingUpdates}</span>
            </div>
        );
    } else {
        const updates = cardUpdates(patchNotes, currentItems);
        updatesBody = (
            <>
                {patchNotesError ? (
                    <div style={{ ...statusLine(MUTED), marginBottom: SPACE.xs }}>{ui.versionNoData}</div>
                ) : null}
                {hasUpdate && latestBuild ? (
                    <div
                        className="scn-chip scn-chip--gold"
                        style={{ alignSelf: "flex-start", marginBottom: SPACE.xs }}
                    >
                        {ui.versionUpdateBanner(latestBuild.buildId)}
                    </div>
                ) : null}
                <NewsList
                    items={updates.items}
                    big={inline}
                    kind="update"
                    emptyText={updates.source === "steamdb" ? ui.patchNotesEmpty : ui.noUpdates}
                />
            </>
        );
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
                {activeTab === "news" && feedSource ? (
                    <span className="scn-chip scn-chip--accent" style={{ maxWidth: 180 }}>
                        <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                            {feedSource}
                        </span>
                    </span>
                ) : null}
                {activeTab === "updates" && showTabs ? (
                    <span className="scn-chip scn-chip--accent">
                        {patchNotes.length > 0 ? ui.updatesSourceSteamDb : ui.updatesSourceSteam}
                    </span>
                ) : null}
                {canOpenPage ? (
                    <Focusable
                        role="link"
                        onActivate={openPageOnce}
                        onClick={openPageOnce}
                        onKeyDown={(event: KeyboardEvent<HTMLDivElement>) => {
                            if (isActivationKey(event)) {
                                event.preventDefault();
                                openPageOnce();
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
                        onActivate={toggleCollapsedOnce}
                        onClick={toggleCollapsedOnce}
                        onKeyDown={(event: KeyboardEvent<HTMLDivElement>) => {
                            if (isActivationKey(event)) {
                                event.preventDefault();
                                toggleCollapsedOnce();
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

                    {showTabs ? (
                        <div
                            role="tablist"
                            style={{
                                display: "flex",
                                gap: SPACE.xs,
                                borderBottom: BORDER,
                                marginBottom: SPACE.sm,
                            }}
                        >
                            {(["news", "updates"] as CardTab[]).map((value) => (
                                <Focusable
                                    key={value}
                                    role="tab"
                                    aria-selected={activeTab === value}
                                    tabIndex={activeTab === value ? 0 : -1}
                                    onActivate={() => setTab(value)}
                                    onClick={() => setTab(value)}
                                    onKeyDown={(event: KeyboardEvent<HTMLDivElement>) => {
                                        if (isActivationKey(event)) {
                                            event.preventDefault();
                                            setTab(value);
                                        }
                                    }}
                                    className={"scn-tab" + (activeTab === value ? " scn-tab--active" : "")}
                                    style={cardTabStyle(activeTab === value)}
                                >
                                    <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                                        {value === "news" ? ui.news : ui.updates}
                                        {value === "updates" && hasUpdate ? (
                                            <span
                                                title={ui.updatesBadge}
                                                aria-label={ui.updatesBadge}
                                                style={{
                                                    width: 6,
                                                    height: 6,
                                                    borderRadius: "50%",
                                                    background: ACCENT,
                                                    display: "inline-block",
                                                }}
                                            />
                                        ) : null}
                                    </span>
                                </Focusable>
                            ))}
                        </div>
                    ) : null}

                    {activeTab === "news" ? body : updatesBody}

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
                    // Steam's placeholder centers its text; the card is its own layout.
                    textAlign: "left",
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
