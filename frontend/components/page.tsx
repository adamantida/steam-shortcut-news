import { DialogButton, Focusable, Spinner, TextField } from "@steambrew/client";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { achievementTotals } from "../core/achievement-list";
import { clearApiCaches, fetchAppDetails, fetchPatchNotes, fetchStoreNews } from "../core/api";
import { debugLog, warn } from "../core/debug";
import type { ApiFailure } from "../core/errors";
import { getShortcutExe, getShortcuts, type ShortcutInfo } from "../core/library";
import { describeManualCheck, type ManualCheck } from "../core/manual-match";
import { loadSeen, markSeen, newestEntry, unreadGids, type SeenEntry } from "../core/news-seen";
import { cacheOverlayIcons, overlayIconSignature, overlayStatus, syncOverlayIcons } from "../core/overlay";
import { loadAchievementsFor, resolveShortcut, type AchievementView } from "../core/resolve";
import { patchNoteToNewsItem, type PatchNote } from "../core/rss";
import { takeSelection, takeTab } from "../core/selection";
import { buildIdForLabel, formatVersionLabel, latestBuildOf, versionState, type VersionRecord } from "../core/version";
import { readVersion as readVersionRecord, saveVersion as saveVersionRecord } from "../core/version-watch";
import { parseAppIdInput, steamHeaderImage, type Mapping, type NewsItem } from "../core/steam";
import { loadMapping, saveMapping } from "../core/store";
import type { UiStrings } from "../core/strings";
import {
    ACCENT,
    ACCENT_BACKGROUND,
    BORDER,
    BORDER_ACCENT,
    BORDER_SOFT,
    DANGER,
    FAINT,
    FONT_FAMILY,
    GOLD,
    HEADING,
    MUTED,
    RADIUS_ICON,
    SPACE,
    SUCCESS,
    SURFACE,
    SURFACE_DEEP,
    SURFACE_PANEL,
    SURFACE_RAISED,
    TEXT,
    TYPE,
    isActivationKey,
    progressPercent,
} from "../core/theme";
import { shouldReloadNews, stillOn } from "../core/ui-guards";
import { useUiStrings } from "../core/use-language";
import { useConfig, useMapping } from "../core/use-store";
import { AchievementsView } from "./achievements-view";
import { NewsList, UpdatesList } from "./news-list";
import { StatusGlyph } from "./status-glyph";

type Tab = "news" | "updates" | "achievements";

/** A3-5: stable ids wire each tab to the panel it controls. */
const TAB_IDS: Record<Tab, string> = {
    news: "scn-tab-news",
    updates: "scn-tab-updates",
    achievements: "scn-tab-achievements",
};
const TAB_ORDER: Tab[] = ["news", "updates", "achievements"];

/** One shared empty answer: an unloaded or unowned feed has nothing unread. */
const NO_UNREAD: Set<string> = new Set();

function tabPanelId(tab: Tab): string {
    return "scn-tabpanel-" + tab;
}

/** #9/#21: how long the page keeps retrying an unreadable library before saying so. */
const LIBRARY_RETRY_INTERVAL_MS = 1000;
const LIBRARY_RETRY_ATTEMPTS = 15;

const pageLayout: React.CSSProperties = {
    display: "flex",
    height: "100%",
    minHeight: 0,
    color: TEXT,
    background: SURFACE_DEEP,
    boxSizing: "border-box",
    fontFamily: FONT_FAMILY,
    textAlign: "left",
};

const sidebarLayout: React.CSSProperties = {
    width: 280,
    flexShrink: 0,
    height: "100%",
    minHeight: 0,
    display: "flex",
    flexDirection: "column",
    background: SURFACE_PANEL,
    borderRight: BORDER,
    boxSizing: "border-box",
};

/** The shortcut rows scroll on their own; the games count and search stay put. */
const sidebarListStyle: React.CSSProperties = {
    flex: 1,
    minHeight: 0,
    overflowY: "auto",
    padding: "0 " + SPACE.lg + "px " + SPACE.xl + "px",
};

const contentLayout: React.CSSProperties = {
    flex: 1,
    minWidth: 0,
    minHeight: 0,
    display: "flex",
    flexDirection: "column",
    gap: SPACE.lg,
    padding: 20,
    boxSizing: "border-box",
    // Only the panel scrolls; the hero and the tabs stay put.
    overflow: "hidden",
};

const emptyPageStyle: React.CSSProperties = {
    height: "100%",
    minHeight: 0,
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    padding: SPACE.xl,
    boxSizing: "border-box",
    color: TEXT,
    background: SURFACE_DEEP,
    fontFamily: FONT_FAMILY,
};

/** #24: a real tab, focusable and announced with its selected state. */
function TabButton(props: {
    id: string;
    controls: string;
    active: boolean;
    onClick: () => void;
    /** A dot for "there is something new behind this tab". */
    badge?: boolean;
    badgeLabel?: string;
    children: React.ReactNode;
}): JSX.Element {
    const activate = (): void => props.onClick();
    return (
        <Focusable
            id={props.id}
            role="tab"
            aria-selected={props.active}
            aria-controls={props.controls}
            // A3-5: only the selected tab is a tab stop; the arrows move inside the tablist.
            tabIndex={props.active ? 0 : -1}
            onActivate={activate}
            onClick={activate}
            className={"scn-tab-pill" + (props.active ? " scn-tab-pill--active" : "")}
            onKeyDown={(event: React.KeyboardEvent<HTMLDivElement>) => {
                if (isActivationKey(event)) {
                    event.preventDefault();
                    activate();
                }
            }}
        >
            <span style={{ display: "inline-flex", alignItems: "center", gap: SPACE.xs }}>
                {props.children}
                {props.badge ? (
                    <span
                        title={props.badgeLabel}
                        aria-label={props.badgeLabel}
                        style={{
                            width: 6,
                            height: 6,
                            borderRadius: "50%",
                            background: GOLD,
                            display: "inline-block",
                        }}
                    />
                ) : null}
            </span>
        </Focusable>
    );
}

/**
 * A3-5: the panel a tab controls. It repeats the page column's flex layout so
 * wrapping the tab body changes no spacing.
 */
const tabPanelStyle: React.CSSProperties = {
    display: "flex",
    flexDirection: "column",
    gap: SPACE.md,
    minWidth: 0,
};

function TabPanel(props: { tab: Tab; children: React.ReactNode }): JSX.Element {
    return (
        <div
            role="tabpanel"
            id={tabPanelId(props.tab)}
            aria-labelledby={TAB_IDS[props.tab]}
            tabIndex={0}
            className="scn-tab-panel"
            style={tabPanelStyle}
        >
            {props.children}
        </div>
    );
}

function LoadingLine(props: { text: string }): JSX.Element {
    return (
        <div style={{ display: "flex", gap: SPACE.sm, alignItems: "center", color: MUTED, fontSize: TYPE.body }}>
            <Spinner style={{ width: 16, height: 16 }} /> {props.text}
        </div>
    );
}

/** The page-level empty/loading card: icon or spinner, optional title, text and actions. */
function StateCard(props: {
    title?: string;
    text: string;
    loading?: boolean;
    actions?: React.ReactNode;
    note?: string | null;
}): JSX.Element {
    return (
        <div
            className="scn-card"
            style={{ display: "flex", flexDirection: "column", gap: SPACE.sm, padding: SPACE.lg, maxWidth: 640 }}
        >
            {props.loading ? (
                <LoadingLine text={props.text} />
            ) : (
                <div style={{ display: "flex", alignItems: "center", gap: SPACE.sm }}>
                    <StatusGlyph color={MUTED} />
                    {props.title ? (
                        <div style={{ color: HEADING, fontSize: TYPE.title, fontWeight: 600 }}>{props.title}</div>
                    ) : null}
                </div>
            )}
            {!props.loading ? (
                <div style={{ color: MUTED, fontSize: TYPE.body, lineHeight: 1.5 }}>{props.text}</div>
            ) : null}
            {props.actions ? (
                <div style={{ display: "flex", gap: SPACE.sm, flexWrap: "wrap", marginTop: SPACE.xs }}>
                    {props.actions}
                </div>
            ) : null}
            {props.note ? (
                <div style={{ color: MUTED, fontSize: TYPE.meta, lineHeight: 1.45 }}>{props.note}</div>
            ) : null}
        </div>
    );
}

/** A quiet inline card for "nothing here yet" content states. */
function MutedCard(props: { text: string }): JSX.Element {
    return (
        <div
            className="scn-card"
            style={{
                display: "flex",
                alignItems: "center",
                gap: SPACE.sm,
                padding: SPACE.md,
                color: MUTED,
                fontSize: TYPE.body,
                lineHeight: 1.5,
            }}
        >
            <StatusGlyph color={MUTED} />
            <span>{props.text}</span>
        </div>
    );
}

/** A failure card: red-tinted surface, the message and a retry button. */
function FailureCard(props: { text: string; retryLabel: string; onRetry: () => void }): JSX.Element {
    return (
        <div
            className="scn-card"
            style={{
                display: "flex",
                alignItems: "center",
                gap: SPACE.sm,
                flexWrap: "wrap",
                padding: SPACE.md,
                border: "1px solid " + DANGER + "59",
                background: DANGER + "14",
            }}
        >
            <StatusGlyph color={DANGER} />
            <div style={{ flex: 1, minWidth: 180, color: TEXT, fontSize: TYPE.body, lineHeight: 1.5 }}>{props.text}</div>
            <DialogButton className="scn-button" onClick={props.onRetry}>
                {props.retryLabel}
            </DialogButton>
        </div>
    );
}

/** One letter for the 32px sidebar tile; the shortcut list exposes no artwork. */
function gameInitial(name: string): string {
    const trimmed = name.trim();
    return trimmed.length > 0 ? trimmed.charAt(0).toUpperCase() : "?";
}

function mappingDescription(mapping: Mapping | null, autoResolve: boolean, ui: UiStrings): string {
    if (!mapping) {
        return autoResolve ? ui.mappingNoneAuto : ui.mappingNoneManual;
    }
    const verified =
        mapping.source === "store" ? (mapping.verified ? ui.mappingVerified : ui.mappingUnverified) : "";
    return ui.mappingSummary(mapping.name, mapping.steamAppId) + verified;
}

export function ShortcutNewsPage(): JSX.Element {
    const ui = useUiStrings();
    const config = useConfig();
    const mappingTable = useMapping();
    // #26: display-only config fields are read through this ref, so saving e.g.
    // showHiddenAchievements does not re-run the news/achievement loads.
    const configRef = useRef(config);
    configRef.current = config;

    // #9/#21: null means "Steam's library could not be read", which is not an
    // empty library. Only a proven [] may claim there are no shortcuts.
    const [shortcuts, setShortcuts] = useState<ShortcutInfo[] | null>(() => getShortcuts());
    const [libraryGaveUp, setLibraryGaveUp] = useState(false);
    const [libraryRetry, setLibraryRetry] = useState(0);
    // #21: an empty array is only *proven* empty once the collection store had time to fill.
    // A non-empty first read is proof on its own; anything else keeps the retry loop running
    // so the page never claims "no shortcuts" while Steam is still hydrating.
    const [librarySettled, setLibrarySettled] = useState(() => shortcuts !== null && shortcuts.length > 0);
    const [pendingSelection] = useState<number | null>(() => takeSelection());
    const [pendingTab] = useState<Tab | null>(() => takeTab());
    const [selected, setSelected] = useState<number | null>(null);
    // The row handler stays stable, so it reads the live selection through a ref.
    const selectedRef = useRef<number | null>(selected);
    selectedRef.current = selected;
    const [tab, setTab] = useState<Tab>(() => pendingTab ?? "news");
    const [actionNotice, setActionNotice] = useState<string | null>(null);
    const [matchNotice, setMatchNotice] = useState<string | null>(null);
    const [sidebarQuery, setSidebarQuery] = useState("");

    const [news, setNews] = useState<NewsItem[]>([]);
    // #25: the AppID the items/error/loading belong to; rendering is keyed on it.
    const [newsOwner, setNewsOwner] = useState<number | null>(null);
    const [newsLoading, setNewsLoading] = useState(false);
    const [newsError, setNewsError] = useState<ApiFailure | null>(null);
    const [newsRefresh, setNewsRefresh] = useState(0);
    // #94: the newest post seen per shortcut; stored in localStorage.
    const [seen, setSeen] = useState<Record<string, SeenEntry>>(() => loadSeen());

    // #29: SteamDB patch notes and the saved version record for the selection.
    const [patchNotes, setPatchNotes] = useState<PatchNote[]>([]);
    const [patchNotesOwner, setPatchNotesOwner] = useState<number | null>(null);
    const [patchNotesLoading, setPatchNotesLoading] = useState(false);
    const [patchNotesError, setPatchNotesError] = useState<ApiFailure | null>(null);
    const [versionRecord, setVersionRecord] = useState<VersionRecord | null>(null);
    const [versionOwner, setVersionOwner] = useState<number | null>(null);
    const [versionEditorOpen, setVersionEditorOpen] = useState(false);
    const [versionDraft, setVersionDraft] = useState("");
    const [versionBusy, setVersionBusy] = useState(false);
    const [versionNotice, setVersionNotice] = useState<string | null>(null);
    const [versionNoticeError, setVersionNoticeError] = useState(false);

    const [achievementView, setAchievementView] = useState<AchievementView | null>(null);
    const [achievementGameId, setAchievementGameId] = useState<number | null>(null);
    const [achievementsLoading, setAchievementsLoading] = useState(false);
    const [achievementsRefresh, setAchievementsRefresh] = useState(0);

    const [editorOpen, setEditorOpen] = useState(false);
    const [manualValue, setManualValue] = useState("");
    const [manualBusy, setManualBusy] = useState(false);
    // #96: the matched game waits here until the player confirms or rejects it.
    const [manualCheck, setManualCheck] = useState<ManualCheck | null>(null);

    const newsToken = useRef(0);
    const patchNotesToken = useRef(0);
    const versionToken = useRef(0);
    const achievementsToken = useRef(0);
    const pageIconsRef = useRef<string>("");
    const viewOwnerRef = useRef<string>("");

    const selectedShortcut = useMemo(
        () => (shortcuts === null ? null : shortcuts.find((shortcut) => shortcut.appid === selected) ?? null),
        [shortcuts, selected],
    );
    const currentMapping = selected !== null ? mappingTable[String(selected)] ?? null : null;
    // The sidebar filters on the shortcut name and on the mapped Steam name.
    // A selection that is filtered out stays selected: the content keeps it.
    const visibleShortcuts = useMemo(() => {
        const list = shortcuts ?? [];
        const query = sidebarQuery.trim().toLowerCase();
        if (!query) {
            return list;
        }
        return list.filter((shortcut) => {
            const mapped = mappingTable[String(shortcut.appid)];
            return (
                shortcut.name.toLowerCase().includes(query)
                || (mapped ? mapped.name.toLowerCase().includes(query) : false)
            );
        });
    }, [shortcuts, mappingTable, sidebarQuery]);
    const visibleCount = visibleShortcuts.length;
    // #26: the news load depends on this AppID, not on the identity of the whole mapping table.
    const selectedSteamAppId = selectedShortcut ? mappingTable[String(selectedShortcut.appid)]?.steamAppId ?? null : null;
    // #94: no stored marker means nothing is new — a fresh install never invents a badge.
    const seenEntry = selected !== null ? seen[String(selected)] ?? null : null;
    const unread = useMemo(() => {
        if (!currentMapping || newsOwner === null || newsOwner !== currentMapping.steamAppId) {
            return NO_UNREAD;
        }
        return unreadGids(news, seenEntry);
    }, [currentMapping, newsOwner, news, seenEntry]);
    // A3-2: the achievements load depends on these primitives too, because the store
    // rebuilds every mapping object on any write, including one for another game.
    const currentMappingAppid = currentMapping ? currentMapping.appid : null;
    const currentMappingSteamAppId = currentMapping ? currentMapping.steamAppId : null;
    // The hero only trusts an achievement view that belongs to this mapping.
    const heroView = achievementGameId === currentMapping?.steamAppId ? achievementView : null;
    const heroTotals = heroView ? achievementTotals(heroView.achievements) : null;
    const heroSource = heroView ? heroView.progressSource : null;
    const heroLocalStore = heroSource === "emulator" && heroView ? heroView.localStore : null;
    const heroHasProgress = heroTotals !== null && heroSource !== null && heroTotals.total > 0;
    const heroPercent = heroHasProgress && heroTotals ? Math.round(progressPercent(heroTotals.earned, heroTotals.total)) : 0;
    const heroArt = steamHeaderImage(currentMapping?.steamAppId);

    // A3-5: the standard tabs keyboard contract — Left/Right move the selection
    // and the focus, Home/End jump to the first and last tab.
    const handleTabKeyDown = (event: React.KeyboardEvent<HTMLDivElement>): void => {
        const index = TAB_ORDER.indexOf(tab);
        let next = -1;
        if (event.key === "ArrowRight") {
            next = (index + 1) % TAB_ORDER.length;
        } else if (event.key === "ArrowLeft") {
            next = (index - 1 + TAB_ORDER.length) % TAB_ORDER.length;
        } else if (event.key === "Home") {
            next = 0;
        } else if (event.key === "End") {
            next = TAB_ORDER.length - 1;
        }
        if (next < 0 || next === index) {
            return;
        }
        event.preventDefault();
        const target = TAB_ORDER[next];
        setTab(target);
        // The tab node lives in the library document, not in the plugin's own one.
        const node = event.currentTarget.ownerDocument.getElementById(TAB_IDS[target]);
        node?.focus();
    };

    // The collection store may still be filling when the page mounts. Retry until a
    // non-empty read proves the library, or until the window closes; only then may an
    // empty array be shown as "no shortcuts". An unknown (null) read keeps its own state.
    useEffect(() => {
        if (librarySettled) {
            setLibraryGaveUp(false);
            return (): void => undefined;
        }
        setLibraryGaveUp(false);
        let attempts = 0;
        let missing = shortcuts === null;
        const timer = setInterval(() => {
            attempts += 1;
            const list = getShortcuts();
            if (list !== null) {
                missing = false;
                setShortcuts(list);
                if (list.length > 0) {
                    clearInterval(timer);
                    setLibrarySettled(true);
                    // A "library could not be read" notice is no longer true.
                    setActionNotice(null);
                    return;
                }
            }
            if (attempts >= LIBRARY_RETRY_ATTEMPTS) {
                clearInterval(timer);
                setLibrarySettled(true);
                setLibraryGaveUp(missing && list === null);
            }
        }, LIBRARY_RETRY_INTERVAL_MS);
        return (): void => clearInterval(timer);
    }, [librarySettled, libraryRetry]);

    // Preselect the shortcut the card handed over, or the first one in the library.
    useEffect(() => {
        if (shortcuts === null || shortcuts.length === 0) {
            return;
        }
        if (selected !== null && shortcuts.some((shortcut) => shortcut.appid === selected)) {
            return;
        }
        const wanted =
            pendingSelection !== null && shortcuts.some((shortcut) => shortcut.appid === pendingSelection)
                ? pendingSelection
                : shortcuts[0].appid;
        setSelected(wanted);
    }, [shortcuts, selected, pendingSelection]);

    // News: resolve a match first, then fetch. A successful match emits saveMapping and
    // re-runs this effect with the stored mapping, so each request happens once.
    useEffect(() => {
        newsToken.current += 1;
        const token = newsToken.current;
        setMatchNotice(null);

        if (!selectedShortcut) {
            setNewsOwner(null);
            setNews([]);
            setNewsError(null);
            setNewsLoading(false);
            return (): void => {
                newsToken.current += 1;
            };
        }

        // #25: claim the AppID before the request so the previous game's items,
        // error and spinner can never render under this shortcut's header.
        setNewsOwner(selectedSteamAppId);
        setNews([]);
        setNewsError(null);

        if (selectedSteamAppId === null) {
            if (!config.autoResolve) {
                setNewsLoading(false);
                setMatchNotice(ui.noMatchYetNotice);
                return (): void => {
                    newsToken.current += 1;
                };
            }

            setNewsLoading(true);
            void (async () => {
                const resolved = await resolveShortcut(selectedShortcut, configRef.current);
                if (token !== newsToken.current) {
                    return;
                }
                if (!resolved) {
                    warn("no Steam match for", selectedShortcut.name);
                    setNewsLoading(false);
                    setMatchNotice(ui.noMatchFailedNotice);
                }
                // On success the mapping subscription re-runs this effect and fetches news.
            })();
            return (): void => {
                newsToken.current += 1;
            };
        }

        setNewsLoading(true);
        void (async () => {
            const result = await fetchStoreNews(selectedSteamAppId, config.language);
            if (token !== newsToken.current) {
                return;
            }
            if (result.error) {
                setNewsError(result.error);
                setNewsLoading(false);
                return;
            }
            debugLog(selectedShortcut.name, "->", selectedSteamAppId, "news:", result.data.length);
            setNews(result.data);
            setNewsLoading(false);
        })();

        return (): void => {
            newsToken.current += 1;
        };
    }, [selectedShortcut, selectedSteamAppId, config.autoResolve, config.language, newsRefresh]);

    // #94: the News tab being open with a loaded feed marks it seen. A refused
    // storage write leaves the badge in place instead of pretending it cleared.
    useEffect(() => {
        if (tab !== "news" || !selectedShortcut || newsLoading || newsError) {
            return;
        }
        if (newsOwner === null || newsOwner !== selectedSteamAppId || news.length === 0) {
            return;
        }
        const newest = newestEntry(news);
        if (!newest) {
            return;
        }
        const stored = seen[String(selectedShortcut.appid)] ?? null;
        if (stored && stored.gid === newest.gid && stored.date === newest.date) {
            return;
        }
        if (markSeen(selectedShortcut.appid, news)) {
            setSeen(loadSeen());
        }
    }, [tab, selectedShortcut, newsLoading, newsError, newsOwner, selectedSteamAppId, news, seen]);

    // #29: SteamDB patch notes load as soon as a shortcut is selected, so the
    // Updates tab badge is right before the tab is even opened.
    useEffect(() => {
        patchNotesToken.current += 1;
        const token = patchNotesToken.current;

        setPatchNotes([]);
        setPatchNotesError(null);
        setPatchNotesOwner(null);
        if (!selectedSteamAppId) {
            setPatchNotesLoading(false);
            return;
        }

        setPatchNotesLoading(true);
        void (async () => {
            const result = await fetchPatchNotes(selectedSteamAppId);
            if (token !== patchNotesToken.current) {
                return;
            }
            setPatchNotesOwner(selectedSteamAppId);
            setPatchNotesLoading(false);
            if (result.error) {
                // The tab falls back to the Steam news feed, so this is not an error state.
                setPatchNotesError(result.error);
                return;
            }
            setPatchNotes(result.data);
        })();
    }, [selectedSteamAppId, newsRefresh]);

    // The saved version record for the selected shortcut; a different game starts clean.
    useEffect(() => {
        versionToken.current += 1;
        const token = versionToken.current;

        setVersionRecord(null);
        setVersionOwner(null);
        setVersionEditorOpen(false);
        setVersionNotice(null);
        setVersionNoticeError(false);
        // A save or a manual verification started for the previous game must not
        // leave the new one busy; its own late answer is dropped by the stillOn()
        // guard.
        setVersionBusy(false);
        setManualBusy(false);
        setManualCheck(null);
        if (!selectedShortcut) {
            return;
        }
        const appid = selectedShortcut.appid;
        void (async () => {
            const record = await readVersionRecord(appid);
            if (token !== versionToken.current) {
                return;
            }
            setVersionRecord(record);
            setVersionOwner(appid);
        })();
    }, [selectedShortcut]);

    // Achievements: clear the previous game's view before every load, and only accept
    // the answer of the latest token.
    useEffect(() => {
        achievementsToken.current += 1;
        const token = achievementsToken.current;

        viewOwnerRef.current = "";
        setAchievementView(null);
        setAchievementGameId(null);
        setAchievementsLoading(false);

        // The hero shows the stats on every tab, so the view loads eagerly; the
        // achievements tab then opens on a warm cache instead of a spinner.
        if (currentMappingSteamAppId === null || currentMappingAppid === null) {
            return (): void => {
                achievementsToken.current += 1;
            };
        }

        // Claim the slot before the request starts: a render between this effect and
        // the answer shows a spinner, never the previous game's list or a false error.
        setAchievementGameId(currentMappingSteamAppId);
        setAchievementsLoading(true);
        void (async () => {
            try {
                const view = await loadAchievementsFor(
                    currentMappingSteamAppId,
                    configRef.current,
                    currentMappingAppid,
                    getShortcutExe(currentMappingAppid),
                );
                if (token !== achievementsToken.current) {
                    return;
                }
                setAchievementView(view);
                viewOwnerRef.current = String(currentMappingAppid) + ":" + String(currentMappingSteamAppId);
            } catch {
                if (token === achievementsToken.current) {
                    setActionNotice(ui.achievementsLoadFailedNotice);
                }
            } finally {
                if (token === achievementsToken.current) {
                    setAchievementsLoading(false);
                }
            }
        })();

        return (): void => {
            achievementsToken.current += 1;
        };
    }, [
        currentMappingSteamAppId,
        currentMappingAppid,
        config.apiKey,
        config.language,
        config.readEmulatorStores,
        achievementsRefresh,
    ]);

    // The full page is a separate route: sync the icon manifest here too, so a
    // player who never opens the game page still gets toast art, and download
    // it from the Steam process instead of waiting for the game to start.
    useEffect(() => {
        if (currentMappingAppid === null || currentMappingSteamAppId === null || !achievementView) {
            return;
        }
        if (achievementView.achievements.length === 0) {
            return;
        }
        if (viewOwnerRef.current !== String(currentMappingAppid) + ":" + String(currentMappingSteamAppId)) {
            return;
        }
        const exe = getShortcutExe(currentMappingAppid);
        if (!exe) {
            return;
        }
        const signature = overlayIconSignature(currentMappingAppid, achievementView.achievements);
        if (pageIconsRef.current === signature) {
            return;
        }
        pageIconsRef.current = signature;
        let cancelled = false;
        void (async () => {
            const status = await overlayStatus(exe, currentMappingSteamAppId);
            if (cancelled || !status?.installed) {
                return;
            }
            const result = await syncOverlayIcons(exe, currentMappingSteamAppId, achievementView.achievements);
            if (cancelled || !result.ok) {
                pageIconsRef.current = "";
                return;
            }
            const afterSync = await overlayStatus(exe, currentMappingSteamAppId);
            if (cancelled || !afterSync?.icons?.missing?.length) {
                return;
            }
            await cacheOverlayIcons(exe, currentMappingSteamAppId, achievementView.achievements, afterSync.icons.missing);
        })();
        return (): void => {
            cancelled = true;
        };
    }, [currentMappingAppid, currentMappingSteamAppId, achievementView]);

    // #21: the empty and unknown branches render actionNotice, so a rescan always answers.
    const rescan = useCallback(() => {
        const list = getShortcuts();
        setShortcuts(list);
        setLibraryGaveUp(false);
        if (list === null) {
            // Unknown is not empty: keep the unknown state, restart the read and say so.
            setLibrarySettled(false);
            setActionNotice(ui.libraryUnknownBody);
            setLibraryRetry((value) => value + 1);
            return;
        }
        // The user asked for a read and it succeeded; an empty answer is now an answer.
        setLibrarySettled(true);
        setActionNotice(list.length === 0 ? ui.rescanEmpty : ui.rescanFound(list.length));
    }, [ui]);

    const refreshAll = useCallback(async () => {
        // #11: an explicit refresh must bypass the positive/negative HTTP caches.
        const cleared = await clearApiCaches();
        setActionNotice(cleared ? ui.refreshedNotice : ui.refreshFailedNotice);
        setNewsRefresh((value) => value + 1);
        setAchievementsRefresh((value) => value + 1);
    }, [ui]);

    const selectShortcut = useCallback((appid: number) => {
        // Chrome resets apply even to the row that is already selected: a click
        // on the open row closes its AppID editor.
        setEditorOpen(false);
        setManualCheck(null);
        setActionNotice(null);
        if (!shouldReloadNews(selectedRef.current, appid)) {
            // #34: clicking the selected row used to clear the news owner
            // without re-running the news effect, so the tab waited on a claim
            // that never came back. The effect owns newsOwner; the handler must
            // not clear it unless that effect is going to run again.
            return;
        }
        selectedRef.current = appid;
        setSelected(appid);
        setMatchNotice(null);
    }, []);

    // #96: the mapping write is keyed by the shortcut, so it stays valid even when
    // the player has already opened another game; only the UI answers move.
    const commitManual = useCallback((runAppid: number, steamAppId: number, name: string): boolean => {
        const next: Record<string, Mapping> = { ...loadMapping() };
        next[String(runAppid)] = {
            appid: runAppid,
            steamAppId,
            name,
            source: "manual",
            confirmed: true,
        };
        return saveMapping(next);
    }, []);

    const applyManual = useCallback(async () => {
        if (!selectedShortcut) {
            return;
        }

        // The verification answers after a request; remember which shortcut it
        // was started for so a late answer cannot talk about another game.
        const runAppid = selectedShortcut.appid;
        const steamAppId = parseAppIdInput(manualValue);
        if (!steamAppId) {
            setActionNotice(ui.invalidAppId);
            return;
        }

        setManualCheck(null);
        setManualBusy(true);
        const details = await fetchAppDetails(steamAppId, config.language);
        setManualBusy(false);

        const check = describeManualCheck(steamAppId, details);
        if (check.kind === "failed") {
            setActionNotice(ui.manualVerifyFailed(steamAppId, ui.failureText(check.error)));
            return;
        }
        if (check.kind === "not-game") {
            if (stillOn(runAppid, selectedRef.current)) {
                setActionNotice(ui.manualNotGame(steamAppId, check.type));
            }
            return;
        }
        if (check.kind === "confirm") {
            if (stillOn(runAppid, selectedRef.current)) {
                setActionNotice(null);
                setManualCheck(check);
            }
            return;
        }

        // Age gates and region locks make appdetails answer success:false for a
        // perfectly valid AppID. The user typed it on purpose: keep it.
        if (!commitManual(runAppid, steamAppId, selectedShortcut.name)) {
            if (stillOn(runAppid, selectedRef.current)) {
                setActionNotice(ui.configSaveFailed);
            }
            return;
        }
        if (!stillOn(runAppid, selectedRef.current)) {
            return;
        }
        setActionNotice(ui.manualGated(steamAppId));
        setEditorOpen(false);
        setManualValue(String(steamAppId));
    }, [selectedShortcut, manualValue, config.language, ui, commitManual]);

    const confirmManual = useCallback(() => {
        if (!selectedShortcut || !manualCheck || manualCheck.kind !== "confirm") {
            return;
        }
        const runAppid = selectedShortcut.appid;
        const name = manualCheck.name || selectedShortcut.name;
        if (!commitManual(runAppid, manualCheck.steamAppId, name)) {
            setActionNotice(ui.configSaveFailed);
            return;
        }
        if (!stillOn(runAppid, selectedRef.current)) {
            return;
        }
        setManualCheck(null);
        setActionNotice(ui.manualMatched(name));
        setEditorOpen(false);
        setManualValue(String(manualCheck.steamAppId));
    }, [selectedShortcut, manualCheck, commitManual, ui]);

    // "That is not my game" keeps the editor and the typed value so the player
    // can correct the AppID without starting over.
    const rejectManual = useCallback(() => {
        setManualCheck(null);
    }, []);

    const clearMapping = useCallback(() => {
        if (!selectedShortcut) {
            return;
        }
        const next: Record<string, Mapping> = { ...mappingTable };
        delete next[String(selectedShortcut.appid)];
        if (!saveMapping(next)) {
            setActionNotice(ui.configSaveFailed);
            return;
        }
        setEditorOpen(false);
        setManualCheck(null);
        setActionNotice(ui.matchClearedNotice);
    }, [selectedShortcut, mappingTable, ui]);

    const toggleEditor = useCallback(() => {
        const next = !editorOpen;
        setManualCheck(null);
        if (next) {
            setManualValue(currentMapping ? String(currentMapping.steamAppId) : "");
        }
        setEditorOpen(next);
    }, [currentMapping, editorOpen]);

    // #29: the newest SteamDB build and the saved record decide the badge and banner.
    // "unknown" stays distinct from "current": no data never means "up to date".
    // The notes belong to the previous game until their owner claim matches, so a
    // stale "Latest: build …" can never paint under the new header.
    const latestBuild =
        currentMapping !== null && patchNotesOwner === currentMapping.steamAppId ? latestBuildOf(patchNotes) : null;
    const savedVersion = selectedShortcut && versionOwner === selectedShortcut.appid ? versionRecord : null;
    const versionStatus = versionState(savedVersion, latestBuild ? latestBuild.buildId : "");
    const hasUpdate = versionStatus === "update" && latestBuild !== null;
    const versionText = formatVersionLabel(savedVersion) || ui.versionNotSet;
    const steamDbFailed = patchNotesError !== null
        || (currentMapping !== null && patchNotesOwner === currentMapping.steamAppId && patchNotes.length === 0);

    const openVersionEditor = useCallback(() => {
        setVersionDraft(savedVersion ? savedVersion.label : "");
        setVersionNotice(null);
        setVersionNoticeError(false);
        setVersionEditorOpen(true);
    }, [savedVersion]);

    const commitVersion = useCallback(async () => {
        if (!selectedShortcut) {
            return;
        }
        const runAppid = selectedShortcut.appid;
        setVersionBusy(true);
        // Saving marks "the build I run": the newest known one, or the previous
        // choice when SteamDB could not answer this time.
        const buildId = buildIdForLabel(
            versionDraft,
            latestBuild ? latestBuild.buildId : "",
            savedVersion ? savedVersion.buildId : "",
        );
        const now = Math.floor(Date.now() / 1000);
        const label = versionDraft.trim();
        const ok = await saveVersionRecord(runAppid, { label, buildId, checkedAt: now });
        // The save answers after a request; drop it when another game is open.
        if (!stillOn(runAppid, selectedRef.current)) {
            return;
        }
        setVersionBusy(false);
        if (!ok) {
            setVersionNoticeError(true);
            setVersionNotice(ui.versionSaveFailed);
            return;
        }
        setVersionNoticeError(false);
        setVersionNotice(ui.versionSaved);
        setVersionEditorOpen(false);
        setVersionOwner(runAppid);
        setVersionRecord({
            appid: runAppid,
            label,
            buildId,
            checkedAt: now,
            notifiedBuild: savedVersion ? savedVersion.notifiedBuild : "",
        });
    }, [selectedShortcut, latestBuild, savedVersion, versionDraft, ui]);

    if (shortcuts === null) {
        return (
            <div style={emptyPageStyle}>
                <StateCard
                    loading={!libraryGaveUp}
                    title={libraryGaveUp ? ui.libraryUnknownTitle : undefined}
                    text={libraryGaveUp ? ui.libraryUnknownBody : ui.libraryLoading}
                    actions={
                        <DialogButton className="scn-button" onClick={rescan}>
                            {ui.rescan}
                        </DialogButton>
                    }
                    note={actionNotice}
                />
            </div>
        );
    }

    if (shortcuts.length === 0) {
        if (!librarySettled) {
            return (
                <div style={emptyPageStyle}>
                    <StateCard
                        loading
                        text={ui.libraryLoading}
                        actions={
                            <DialogButton className="scn-button" onClick={rescan}>
                                {ui.rescan}
                            </DialogButton>
                        }
                        note={actionNotice}
                    />
                </div>
            );
        }
        return (
            <div style={emptyPageStyle}>
                <StateCard
                    title={ui.noShortcutsTitle}
                    text={ui.noShortcutsBody}
                    actions={
                        <DialogButton className="scn-button" onClick={rescan}>
                            {ui.rescan}
                        </DialogButton>
                    }
                    note={actionNotice ?? matchNotice}
                />
            </div>
        );
    }

    return (
        <div style={pageLayout}>
            <aside style={sidebarLayout}>
                <div style={{ padding: "24px 20px 12px", display: "flex", flexDirection: "column", gap: SPACE.sm }}>
                    <div
                        style={{
                            color: MUTED,
                            fontSize: TYPE.caption,
                            fontWeight: 600,
                            letterSpacing: "1.2px",
                            textTransform: "uppercase",
                        }}
                    >
                        {ui.pageGamesCount(visibleCount)}
                    </div>
                    <TextField
                        value={sidebarQuery}
                        onChange={(event: React.ChangeEvent<HTMLInputElement>) =>
                            setSidebarQuery(event.currentTarget.value)
                        }
                        placeholder={ui.pageSearchGames}
                        aria-label={ui.pageSearchGames}
                    />
                </div>
                <div className="scn-scroll" style={sidebarListStyle}>
                    {visibleShortcuts.map((shortcut) => {
                        const mapped = mappingTable[String(shortcut.appid)];
                        const active = shortcut.appid === selected;
                        return (
                            <Focusable
                                key={shortcut.appid}
                                onActivate={() => selectShortcut(shortcut.appid)}
                                onClick={() => selectShortcut(shortcut.appid)}
                                className="scn-row"
                                style={{
                                    display: "flex",
                                    alignItems: "center",
                                    gap: 10,
                                    padding: "8px",
                                    borderLeft: "3px solid " + (active ? ACCENT : "transparent"),
                                    borderRadius: RADIUS_ICON,
                                    // Only the selected row paints a background, so .scn-row:hover still shows.
                                    ...(active ? { background: SURFACE_RAISED } : {}),
                                    color: active ? HEADING : TEXT,
                                    cursor: "pointer",
                                }}
                            >
                                <span
                                    className="scn-icon-cell"
                                    aria-hidden="true"
                                    style={{
                                        width: 28,
                                        height: 28,
                                        flexShrink: 0,
                                        display: "flex",
                                        alignItems: "center",
                                        justifyContent: "center",
                                        borderRadius: RADIUS_ICON,
                                        border: active ? BORDER_ACCENT : BORDER_SOFT,
                                        background: active ? ACCENT_BACKGROUND : SURFACE,
                                        color: active ? ACCENT : MUTED,
                                        fontSize: TYPE.body,
                                        fontWeight: 600,
                                    }}
                                >
                                    {gameInitial(shortcut.name)}
                                </span>
                                <span style={{ minWidth: 0, display: "flex", flexDirection: "column", gap: 1 }}>
                                    <span
                                        style={{
                                            fontSize: TYPE.body,
                                            fontWeight: active ? 600 : 500,
                                            overflow: "hidden",
                                            textOverflow: "ellipsis",
                                            whiteSpace: "nowrap",
                                        }}
                                    >
                                        {shortcut.name}
                                    </span>
                                    <span
                                        style={{
                                            fontSize: TYPE.meta,
                                            color: mapped ? MUTED : FAINT,
                                            overflow: "hidden",
                                            textOverflow: "ellipsis",
                                            whiteSpace: "nowrap",
                                        }}
                                    >
                                        {mapped ? mapped.name : ui.notLinkedToSteam}
                                    </span>
                                </span>
                            </Focusable>
                        );
                    })}
                </div>
            </aside>

            <div style={contentLayout}>
                <div className="scn-page-hero scn-hero-enter" style={{ minHeight: 210 }}>
                    {heroArt ? (
                        <div
                            className="scn-page-hero__art"
                            aria-hidden="true"
                            style={{ backgroundImage: 'url("' + heroArt + '")' }}
                        />
                    ) : null}
                    <div className="scn-page-hero__shade" />
                    <div className="scn-page-hero__body" style={{ minHeight: 210, alignItems: "flex-start" }}>
                        {heroArt ? (
                            <img className="scn-page-hero__cover" src={heroArt} alt="" />
                        ) : (
                            <div
                                aria-hidden="true"
                                style={{
                                    width: 96,
                                    height: 96,
                                    flex: "0 0 auto",
                                    display: "flex",
                                    alignItems: "center",
                                    justifyContent: "center",
                                    border: BORDER,
                                    borderRadius: 10,
                                    background: SURFACE_RAISED,
                                    color: MUTED,
                                    fontSize: 32,
                                    fontWeight: 700,
                                }}
                            >
                                {gameInitial(selectedShortcut ? selectedShortcut.name : ui.pluginTitle)}
                            </div>
                        )}
                        <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 6 }}>
                            <div style={{ display: "flex", alignItems: "center", gap: SPACE.sm, flexWrap: "wrap" }}>
                                <span className="scn-page-hero__title">
                                    {selectedShortcut ? selectedShortcut.name : ui.pluginTitle}
                                </span>
                                {currentMapping ? (
                                    <span className="scn-chip scn-chip--accent">{currentMapping.steamAppId}</span>
                                ) : null}
                            </div>
                            <div style={{ color: MUTED, fontSize: TYPE.body, lineHeight: 1.45 }}>
                                {mappingDescription(currentMapping, config.autoResolve, ui)}
                            </div>
                            {heroTotals && heroTotals.total > 0 && heroSource !== null ? (
                                <div className="scn-page-hero__stats" style={{ marginTop: 4 }}>
                                    <span style={{ color: HEADING, fontSize: TYPE.section, fontWeight: 700 }}>
                                        {heroTotals.earned} / {heroTotals.total}
                                    </span>
                                    <span style={{ color: GOLD, fontSize: TYPE.bodyLarge, fontWeight: 600 }}>
                                        {heroPercent}%
                                    </span>
                                    {heroTotals.rareEarned > 0 ? (
                                        <span className="scn-chip scn-chip--gold">
                                            {ui.rare(heroTotals.rareEarned)}
                                        </span>
                                    ) : null}
                                    {heroSource === "emulator" && heroLocalStore ? (
                                        <span className="scn-chip scn-chip--gold">
                                            {ui.local(ui.sourceLabel(heroLocalStore.source))}
                                        </span>
                                    ) : null}
                                    {heroSource === "plugin" ? (
                                        <span className="scn-chip scn-chip--gold">{ui.pluginCopyBadge}</span>
                                    ) : null}
                                </div>
                            ) : null}
                            {heroTotals && heroTotals.total > 0 && heroSource === null ? (
                                <div className="scn-page-hero__stats" style={{ marginTop: 4 }}>
                                    <span className="scn-chip scn-chip--accent" title={ui.listOnly}>
                                        {ui.listOnlyBadge}
                                    </span>
                                </div>
                            ) : null}
                            <div style={{ display: "flex", gap: SPACE.sm, flexWrap: "wrap", marginTop: 4 }}>
                                <div style={{ flex: "0 0 auto" }}>
                                    <DialogButton
                                        className="scn-button"
                                        onClick={() => void refreshAll()}
                                        disabled={newsLoading}
                                    >
                                        {ui.refresh}
                                    </DialogButton>
                                </div>
                                <div style={{ flex: "0 0 auto" }}>
                                    <DialogButton className="scn-button" onClick={toggleEditor}>
                                        {ui.setAppId}
                                    </DialogButton>
                                </div>
                                <div style={{ flex: "0 0 auto" }}>
                                    <DialogButton className="scn-button" onClick={rescan}>
                                        {ui.rescan}
                                    </DialogButton>
                                </div>
                            </div>
                        </div>
                        {heroHasProgress ? (
                            <div
                                className="scn-page-hero__ring-wrap"
                                style={{ alignSelf: "flex-start", marginTop: 25, marginRight: 20 }}
                            >
                                <div
                                    className="scn-page-hero__ring"
                                    style={{ "--scn-ring": heroPercent + "%" } as React.CSSProperties}
                                />
                                <div className="scn-page-hero__ring-text">{heroPercent}%</div>
                            </div>
                        ) : null}
                    </div>
                </div>

                {actionNotice || matchNotice || editorOpen ? (
                    <div style={{ display: "flex", flexDirection: "column", gap: SPACE.sm }}>
                        {actionNotice || matchNotice ? (
                            <div style={{ color: MUTED, fontSize: TYPE.body, lineHeight: 1.45 }}>
                                {actionNotice ?? matchNotice}
                            </div>
                        ) : null}

                        {editorOpen ? (
                            <>
                                <div style={{ display: "flex", gap: SPACE.sm, alignItems: "center", flexWrap: "wrap" }}>
                                    <div style={{ width: 260 }}>
                                        <TextField
                                            value={manualValue}
                                            onChange={(event: React.ChangeEvent<HTMLInputElement>) =>
                                                setManualValue(event.currentTarget.value)
                                            }
                                        />
                                    </div>
                                    <DialogButton
                                        className="scn-button"
                                        onClick={() => void applyManual()}
                                        disabled={manualBusy}
                                    >
                                        {manualBusy ? ui.checking : ui.apply}
                                    </DialogButton>
                                    <DialogButton className="scn-button" onClick={clearMapping} disabled={!currentMapping}>
                                        {ui.clearMatch}
                                    </DialogButton>
                                    <span style={{ fontSize: TYPE.meta, color: MUTED }}>{ui.setAppIdHint}</span>
                                </div>
                                {manualCheck && manualCheck.kind === "confirm" ? (
                                    <div
                                        className="scn-card"
                                        style={{
                                            display: "flex",
                                            gap: SPACE.md,
                                            alignItems: "center",
                                            flexWrap: "wrap",
                                            padding: SPACE.md,
                                            maxWidth: 640,
                                        }}
                                    >
                                        {manualCheck.headerImage ? (
                                            <img
                                                src={manualCheck.headerImage}
                                                alt=""
                                                style={{
                                                    width: 200,
                                                    height: 94,
                                                    objectFit: "cover",
                                                    borderRadius: RADIUS_ICON,
                                                    border: BORDER_SOFT,
                                                    flexShrink: 0,
                                                }}
                                            />
                                        ) : null}
                                        <div
                                            style={{
                                                minWidth: 0,
                                                flex: "1 1 220px",
                                                display: "flex",
                                                flexDirection: "column",
                                                gap: 2,
                                            }}
                                        >
                                            <div style={{ color: HEADING, fontSize: TYPE.title, fontWeight: 600 }}>
                                                {ui.manualConfirmTitle}
                                            </div>
                                            <div style={{ color: TEXT, fontSize: TYPE.body }}>
                                                {ui.manualConfirmBody(manualCheck.name, manualCheck.steamAppId)}
                                            </div>
                                            <div style={{ color: MUTED, fontSize: TYPE.meta, lineHeight: 1.45 }}>
                                                {ui.manualConfirmHint}
                                            </div>
                                        </div>
                                        <div style={{ display: "flex", gap: SPACE.sm, flexWrap: "wrap" }}>
                                            <DialogButton className="scn-button" onClick={confirmManual}>
                                                {ui.manualConfirmYes}
                                            </DialogButton>
                                            <DialogButton className="scn-button" onClick={rejectManual}>
                                                {ui.manualConfirmNo}
                                            </DialogButton>
                                        </div>
                                    </div>
                                ) : null}
                            </>
                        ) : null}
                    </div>
                ) : null}

                <div
                    className="scn-tabs"
                    role="tablist"
                    aria-label={ui.pluginTitle}
                    onKeyDown={handleTabKeyDown}
                    style={{ display: "flex", alignSelf: "stretch" }}
                >
                    <TabButton
                        id={TAB_IDS.news}
                        controls={tabPanelId("news")}
                        active={tab === "news"}
                        badge={unread.size > 0}
                        badgeLabel={ui.newsUnreadBadge}
                        onClick={() => setTab("news")}
                    >
                        {ui.news}
                    </TabButton>
                    <TabButton
                        id={TAB_IDS.updates}
                        controls={tabPanelId("updates")}
                        active={tab === "updates"}
                        badge={hasUpdate}
                        badgeLabel={ui.updatesBadge}
                        onClick={() => setTab("updates")}
                    >
                        {ui.updates}
                    </TabButton>
                    <TabButton
                        id={TAB_IDS.achievements}
                        controls={tabPanelId("achievements")}
                        active={tab === "achievements"}
                        onClick={() => setTab("achievements")}
                    >
                        {ui.achievements}
                    </TabButton>
                </div>

                <div
                    className="scn-page-panel scn-scroll scn-page-enter"
                    style={{ display: "flex", flexDirection: "column", padding: SPACE.xl }}
                >
                    {tab === "news" ? (
                        <TabPanel tab="news">
                            {!currentMapping ? (
                                <MutedCard text={ui.noMatchNewsEmpty} />
                            ) : newsOwner !== currentMapping.steamAppId ? (
                                // #25: the owner does not match yet: never show another game's news.
                                <LoadingLine text={ui.loadingNews} />
                            ) : (
                                <>
                                    {newsLoading ? <LoadingLine text={ui.loadingNews} /> : null}
                                    {!newsLoading && newsError ? (
                                        <FailureCard
                                            text={ui.failureText(newsError)}
                                            retryLabel={ui.retry}
                                            onRetry={() => void refreshAll()}
                                        />
                                    ) : null}
                                    {!newsLoading && !newsError ? (
                                        <NewsList
                                            items={news}
                                            big
                                            kind="news"
                                            emptyText={ui.noNews}
                                            unreadGids={unread}
                                        />
                                    ) : null}
                                </>
                            )}
                        </TabPanel>
                    ) : null}

                    {tab === "updates" ? (
                        <TabPanel tab="updates">
                            <div style={{ display: "flex", flexDirection: "column", gap: SPACE.sm }}>
                                <div style={{ display: "flex", flexDirection: "column", gap: SPACE.xs }}>
                                    <div style={{ display: "flex", alignItems: "center", gap: SPACE.sm, flexWrap: "wrap" }}>
                                        {currentMapping ? (
                                            <span className="scn-chip scn-chip--accent">
                                                {steamDbFailed ? ui.updatesSourceSteam : ui.updatesSourceSteamDb}
                                            </span>
                                        ) : null}
                                        <span style={{ color: MUTED, fontSize: TYPE.meta }}>
                                            {latestBuild
                                                ? ui.versionLatest(
                                                    latestBuild.buildId,
                                                    latestBuild.date ? ui.date(latestBuild.date) : "",
                                                )
                                                : ui.versionLatestUnknown}
                                        </span>
                                    </div>
                                    <div
                                        style={{
                                            display: "flex",
                                            alignItems: "center",
                                            gap: SPACE.sm,
                                            flexWrap: "wrap",
                                            color: TEXT,
                                            fontSize: TYPE.body,
                                        }}
                                    >
                                        <span>
                                            {ui.versionLabel}: {versionText}
                                        </span>
                                        <DialogButton
                                            className="scn-button"
                                            onClick={openVersionEditor}
                                            disabled={!selectedShortcut || versionBusy}
                                        >
                                            {ui.versionEdit}
                                        </DialogButton>
                                    </div>
                                    {versionEditorOpen ? (
                                        <div style={{ display: "flex", alignItems: "center", gap: SPACE.sm, flexWrap: "wrap" }}>
                                            <div style={{ flex: "1 1 180px", minWidth: 0 }}>
                                                <TextField
                                                    value={versionDraft}
                                                    onChange={(event: React.ChangeEvent<HTMLInputElement>) =>
                                                        setVersionDraft(event.currentTarget.value)
                                                    }
                                                />
                                            </div>
                                            <DialogButton
                                                className="scn-button"
                                                onClick={() => void commitVersion()}
                                                disabled={versionBusy}
                                            >
                                                {versionBusy ? ui.checking : ui.versionSave}
                                            </DialogButton>
                                            <DialogButton className="scn-button" onClick={() => setVersionEditorOpen(false)}>
                                                {ui.cancel}
                                            </DialogButton>
                                        </div>
                                    ) : null}
                                    {hasUpdate && latestBuild ? (
                                        <div className="scn-chip scn-chip--gold" style={{ alignSelf: "flex-start" }}>
                                            {ui.versionUpdateBanner(latestBuild.buildId)}
                                        </div>
                                    ) : null}
                                    {versionStatus === "current" ? (
                                        <div style={{ color: MUTED, fontSize: TYPE.meta }}>{ui.versionCurrent}</div>
                                    ) : null}
                                    {versionNotice ? (
                                        <div style={{ color: versionNoticeError ? DANGER : SUCCESS, fontSize: TYPE.meta }}>
                                            {versionNotice}
                                        </div>
                                    ) : null}
                                </div>

                                {!currentMapping ? (
                                    <MutedCard text={ui.versionManualNote} />
                                ) : patchNotesLoading || patchNotesOwner !== currentMapping.steamAppId ? (
                                    <LoadingLine text={ui.loadingUpdates} />
                                ) : steamDbFailed ? (
                                    <>
                                        <div style={{ color: MUTED, fontSize: TYPE.meta, lineHeight: 1.45 }}>
                                            {patchNotesError ? ui.versionNoData : ui.patchNotesEmpty}
                                        </div>
                                        {newsLoading ? <LoadingLine text={ui.loadingUpdates} /> : null}
                                        {!newsLoading && newsError ? (
                                            <FailureCard
                                                text={ui.failureText(newsError)}
                                                retryLabel={ui.retry}
                                                onRetry={() => void refreshAll()}
                                            />
                                        ) : null}
                                        {!newsLoading && !newsError ? <UpdatesList items={news} emptyText={ui.noUpdates} /> : null}
                                    </>
                                ) : (
                                    <NewsList
                                        items={patchNotes.map(patchNoteToNewsItem)}
                                        big
                                        kind="update"
                                        emptyText={ui.patchNotesEmpty}
                                    />
                                )}
                            </div>
                        </TabPanel>
                    ) : null}

                    {tab === "achievements" ? (
                        <TabPanel tab="achievements">
                            {!currentMapping ? (
                                <MutedCard text={ui.achievementsNeedMatch} />
                            ) : (
                                <AchievementsView
                                    view={achievementGameId === currentMapping.steamAppId ? achievementView : null}
                                    loading={
                                        achievementsLoading
                                        || achievementGameId !== currentMapping.steamAppId
                                    }
                                    showHidden={config.showHiddenAchievements}
                                    onRefresh={refreshAll}
                                />
                            )}
                        </TabPanel>
                    ) : null}

                    <div
                        style={{
                            color: FAINT,
                            fontSize: TYPE.meta,
                            lineHeight: 1.4,
                            marginTop: "auto",
                            paddingTop: SPACE.sm,
                            borderTop: BORDER,
                            flexShrink: 0,
                        }}
                    >
                        {ui.footer}
                    </div>
                </div>
            </div>
        </div>
    );
}
