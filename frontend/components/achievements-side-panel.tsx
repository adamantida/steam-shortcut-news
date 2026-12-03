import { DialogButton, Focusable, Spinner } from "@steambrew/client";
import { useEffect, useRef, useState, type CSSProperties } from "react";
import {
    achievementTotals,
    availableFilters,
    availableSorts,
    buildAchievementList,
    isRare,
    type AchievementFilter,
    type AchievementGroupKey,
    type AchievementSort,
} from "../core/achievement-list";
import { debugLog, info } from "../core/debug";
import { EMULATOR_FIXES_EVENT, getEmulatorFixDecision } from "../core/emulator-schema";
import {
    probeEmulatorFix,
    rememberEmulatorFix,
    writeEmulatorSchema,
    type EmulatorProbe,
} from "../core/emulator-fix";
import { getAppName, getShortcutExe, isShortcut } from "../core/library";
import { GOLDBERG_URL, openAchievementsPage, openExternal } from "../core/navigation";
import { restoreToGoldberg } from "../core/plugin-data";
import { loadAchievementsFor, resolveShortcut } from "../core/resolve";
import type { AchievementView } from "../core/resolve";
import { currentAppId, subscribeToRoute } from "../core/router";
import { getSteamAchievementStyles } from "../core/steam-layout";
import type { Achievement, Mapping } from "../core/steam";
import { useUnlockWatcher } from "../core/unlock-watch";
import { emulatorLabel, type AchievementPanelStrings, type UiStrings } from "../core/strings";
import { achievementsLoadKey, stillOn } from "../core/ui-guards";
import { useAchievementPanelStrings, useClientLanguage, useUiStrings } from "../core/use-language";
import {
    installOverlay,
    loadOverlayCardHidden,
    migrateOverlayAchievements,
    migrateOverlaySaves,
    overlayCanMigrate,
    overlayIsDx12,
    overlayLoaderBlockedReason,
    overlayLoaderKind,
    overlayStatus,
    removeOverlay,
    saveOverlayCardHidden,
    syncOverlayIcons,
    testOverlay,
    type OverlayStatus,
} from "../core/overlay";
import { useConfig, useMapping } from "../core/use-store";
import {
    ACCENT,
    BORDER,
    BORDER_ACCENT,
    BORDER_SOFT,
    CARD_BACKGROUND,
    DANGER,
    FAINT,
    GOLD,
    HEADING,
    HIGHLIGHT,
    ICON_PLACEHOLDER,
    MUTED,
    RADIUS_CARD,
    RADIUS_CHIP,
    RADIUS_ICON,
    SHADOW,
    SPACE,
    SUCCESS,
    SUMMARY_GRADIENT,
    SURFACE_GLASS,
    SURFACE_STRONG,
    TEXT,
    TYPE,
    createActivationGuard,
} from "../core/theme";

/** The right column shows this many rows per group before the "show all" action. */
const PANEL_GROUP_LIMIT = 4;
/** The row icon size the compact grouped list uses. */
const ROW_ICON_SIZE = 36;
/** A visible caption: "По умолчанию" alone does not say what it sorts. */
const panelToolbarLabelStyle: CSSProperties = {
    color: MUTED,
    fontSize: TYPE.caption,
    fontWeight: 600,
    letterSpacing: "0.6px",
    textTransform: "uppercase",
    marginBottom: 4,
};

function cn(...values: Array<string | false | null | undefined>): string {
    return values.filter(Boolean).join(" ");
}

function isConcealed(achievement: Achievement, showHidden: boolean): boolean {
    return achievement.hidden && !achievement.unlocked && !showHidden;
}

function filterLabel(filter: AchievementFilter, ui: UiStrings): string {
    switch (filter) {
        case "earned":
            return ui.achievementsFilterEarned;
        case "locked":
            return ui.achievementsFilterLocked;
        case "rare":
            return ui.achievementsFilterRare;
        case "common":
            return ui.achievementsFilterCommon;
        default:
            return ui.achievementsFilterAll;
    }
}

function sortLabel(sort: AchievementSort, ui: UiStrings): string {
    switch (sort) {
        case "rarity":
            return ui.achievementsSortRarity;
        case "unlocked":
            return ui.achievementsSortUnlocked;
        case "name":
            return ui.achievementsSortName;
        default:
            return ui.achievementsSortDefault;
    }
}

function groupLabel(key: AchievementGroupKey, count: number, ui: UiStrings): string {
    switch (key) {
        case "earned":
            return ui.achievementsGroupEarned(count);
        case "locked":
            return ui.achievementsGroupLocked(count);
        default:
            return ui.achievementsGroupAll(count);
    }
}

/**
 * One small panel action. Focusable keeps the keyboard contract; .scn-button
 * carries the hover motion, and the accent border marks it as actionable.
 */
function PanelAction(props: {
    label: string;
    onActivate: () => void;
    /** "link" keeps the external-download semantics; everything else is a button. */
    role?: "button" | "link";
    tone?: "accent" | "muted";
}): JSX.Element {
    const { label, onActivate, role = "button", tone = "accent" } = props;
    // A3-6: a click can arrive as onActivate and as onClick; run the action once
    // per gesture. The guard is per button, so two different actions are free.
    const guard = useRef(createActivationGuard());
    const activate = (): void => {
        if (guard.current()) {
            onActivate();
        }
    };
    // .scn-row supplies the shared hover fill and focus ring; .scn-button the motion.
    return (
        <Focusable
            role={role}
            aria-label={label}
            className="scn-button scn-row"
            onActivate={activate}
            onClick={activate}
            style={{
                display: "inline-flex",
                alignItems: "center",
                padding: "3px 10px",
                borderRadius: RADIUS_CHIP,
                border: tone === "accent" ? BORDER_ACCENT : BORDER_SOFT,
                color: tone === "accent" ? ACCENT : MUTED,
                fontSize: TYPE.meta,
                fontWeight: 600,
                lineHeight: "16px",
                whiteSpace: "nowrap",
                cursor: "pointer",
            }}
        >
            <span>{label}</span>
        </Focusable>
    );
}

/**
 * A compact select for the bare side-panel root. Steam's `Dropdown` needs the
 * client's CommonUI context, which a separate React root mounted into the
 * library page does not have (the button rendered empty and never opened), so
 * the panel grows its own disclosure list: Focusable button + inline options.
 */
function PanelSelect<T extends string>(props: {
    label: string;
    value: T;
    options: Array<{ data: T; label: string }>;
    onChange: (value: T) => void;
}): JSX.Element {
    const { label, value, options, onChange } = props;
    const [open, setOpen] = useState(false);
    const guard = useRef(createActivationGuard());
    const current = options.find((option) => option.data === value)?.label ?? "";
    const toggle = (): void => {
        if (guard.current()) {
            setOpen((previous) => !previous);
        }
    };

    return (
        <div style={{ flex: "1 1 130px", minWidth: 0 }}>
            <div style={panelToolbarLabelStyle}>{label}</div>
            <Focusable
                role="button"
                aria-haspopup="listbox"
                aria-expanded={open}
                aria-label={label + ": " + current}
                className="scn-row scn-button"
                onActivate={toggle}
                onClick={toggle}
                style={{
                    display: "flex",
                    alignItems: "center",
                    gap: SPACE.xs,
                    padding: "6px 8px",
                    border: BORDER,
                    borderRadius: RADIUS_CHIP,
                    background: SURFACE_STRONG,
                    color: TEXT,
                    fontSize: TYPE.body,
                    lineHeight: "16px",
                    cursor: "pointer",
                }}
            >
                <span
                    style={{
                        flex: 1,
                        minWidth: 0,
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                        whiteSpace: "nowrap",
                    }}
                >
                    {current}
                </span>
                <span style={{ color: MUTED, fontSize: TYPE.caption }}>{open ? "▴" : "▾"}</span>
            </Focusable>
            {open ? (
                <div
                    role="listbox"
                    aria-label={label}
                    style={{
                        marginTop: SPACE.xs,
                        padding: 4,
                        border: BORDER,
                        borderRadius: RADIUS_CHIP,
                        background: SURFACE_STRONG,
                        boxShadow: SHADOW,
                    }}
                >
                    {options.map((option) => (
                        <Focusable
                            key={option.data}
                            role="option"
                            aria-selected={option.data === value}
                            className="scn-row"
                            onActivate={() => {
                                onChange(option.data);
                                setOpen(false);
                            }}
                            onClick={() => {
                                onChange(option.data);
                                setOpen(false);
                            }}
                            style={{
                                padding: "5px 8px",
                                borderRadius: 4,
                                color: option.data === value ? HEADING : TEXT,
                                fontSize: TYPE.body,
                                lineHeight: "16px",
                                cursor: "pointer",
                            }}
                        >
                            {option.label}
                        </Focusable>
                    ))}
                </div>
            ) : null}
        </div>
    );
}

/**
 * One Steam achievement icon: the same wrapper, grayscale and rare glow Steam
 * uses, with the icon module's classes when the client exposes them.
 */
function AchievementIcon(props: {
    achievement: Achievement;
    size: number;
    /** #22: neutral means "no progress source" — normal icon, muted, never the locked treatment. */
    state: "locked" | "neutral";
    showHidden: boolean;
    labels: AchievementPanelStrings;
}): JSX.Element {
    const { achievement, size, state, showHidden, labels } = props;
    const iconStyles = getSteamAchievementStyles().icon;
    const neutral = state === "neutral";
    const source = neutral
        ? achievement.icon || achievement.icongray
        : achievement.unlocked
            ? achievement.icon
            : achievement.icongray;
    const concealed = isConcealed(achievement, showHidden);
    const title = concealed ? labels.hidden : achievement.displayName;
    // The glow stays on earned icons only, like Steam's own achievement rows.
    const rare = achievement.unlocked && isRare(achievement);

    // #22: a neutral (list-only) cell keeps its normal icon and only fades;
    // a real locked state gets the shared locked treatment.
    const cellClass = neutral
        ? "scn-icon-cell"
        : achievement.unlocked
            ? "scn-icon-cell scn-icon-cell--unlocked"
            : "scn-icon-cell scn-icon-cell--locked";

    // The shared .scn-icon-cell modifiers own the locked look, so the Steam
    // NotAchieved class is not stacked on top of them.
    return (
        <div
            className={cn(iconStyles.AchievementIconWrapper, cellClass)}
            title={title}
            style={{
                width: size,
                height: size,
                display: "inline-block",
                position: "relative",
                flexShrink: 0,
                overflow: "hidden",
                boxSizing: "border-box",
                borderRadius: RADIUS_ICON,
                border: neutral ? undefined : BORDER_SOFT,
                opacity: neutral ? 0.72 : undefined,
            }}
        >
            {source ? (
                <img
                    src={source}
                    alt=""
                    className={iconStyles.Icon}
                    style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }}
                />
            ) : (
                <div style={{ width: "100%", height: "100%", background: ICON_PLACEHOLDER }} />
            )}
            {rare && iconStyles.RareAchievementIconGlowContainerRoot ? (
                <div className={iconStyles.RareAchievementIconGlowContainerRoot}>
                    <div className={iconStyles.RareAchievementIconGlowContainer}>
                        <div className={iconStyles.RareAchievementIconGlow} />
                    </div>
                </div>
            ) : null}
        </div>
    );
}

/**
 * Steam's right-column section: an AppDetails section with its native heading,
 * bordered right-column container and padded body.
 */
function Section(props: {
    strings: AchievementPanelStrings;
    children: JSX.Element;
}): JSX.Element {
    const styles = getSteamAchievementStyles();
    const section = styles.section;
    const header = styles.header;
    const fallbackSection = !section.AppDetailsSection;
    const fallbackHeader = !header.SectionHeader;

    return (
        <div
            className={cn(section.AppDetailsSection, "shortcut-news-achievements-side")}
            style={
                fallbackSection
                    ? {
                          marginBottom: SPACE.lg,
                          background: CARD_BACKGROUND,
                          border: BORDER_SOFT,
                          borderRadius: RADIUS_CARD,
                          color: TEXT,
                      }
                    : undefined
            }
        >
            <h2
                className={cn(header.SectionHeader, header.PadLeft)}
                style={
                    fallbackHeader
                        ? {
                              color: MUTED,
                              fontSize: TYPE.caption,
                              fontWeight: 600,
                              letterSpacing: "1.2px",
                              textTransform: "uppercase",
                              margin: 0,
                              paddingLeft: SPACE.sm,
                          }
                        : undefined
                }
            >
                <div className={header.Label}>
                    <div className={header.LabelText}>{props.strings.title}</div>
                </div>
            </h2>
            <div
                className={cn(
                    section.AppDetailsSectionContainer,
                    section.AppDetailsSectionHasLabel,
                    section.RightColumnSection,
                )}
                style={!section.RightColumnSection ? { marginTop: 6 } : undefined}
            >
                <div
                    className={section.Body}
                    style={!section.Body ? { padding: 10, display: "flex", flexDirection: "column" } : undefined}
                >
                    {props.children}
                </div>
            </div>
        </div>
    );
}

/**
 * The right-column achievements panel, shaped like Steam's own section:
 * progress highlight, a filter/sort toolbar, grouped earned/locked rows and a
 * link to the full achievements page. It borrows Steam's CSS modules when
 * available.
 */
export function AchievementsSidePanel(): JSX.Element | null {
    const config = useConfig();
    const mappingTable = useMapping();
    const [appid, setAppid] = useState<number | null>(() => currentAppId());
    const [view, setView] = useState<AchievementView | null>(null);
    const [loading, setLoading] = useState(false);
    const [fatal, setFatal] = useState(false);
    const [refresh, setRefresh] = useState(0);
    const [fixProbe, setFixProbe] = useState<EmulatorProbe | null>(null);
    // The last probe answer, kept even when it is not an offer: it explains an
    // empty progress card (no emulator, RUNE-managed, store still empty).
    const [probeInfo, setProbeInfo] = useState<EmulatorProbe | null>(null);
    const [fixStage, setFixStage] = useState<"idle" | "confirm" | "working" | "done" | "error">("idle");
    const [fixMessage, setFixMessage] = useState("");
    const [overlayState, setOverlayState] = useState<OverlayStatus | null>(null);
    const [overlayBusy, setOverlayBusy] = useState(false);
    const [overlayMessage, setOverlayMessage] = useState("");
    const [overlayMessageError, setOverlayMessageError] = useState(false);
    // The overlay card is developer-only information; the player may fold it away.
    const [overlayCardHidden, setOverlayCardHidden] = useState<boolean>(() => loadOverlayCardHidden());
    const [savesDismissed, setSavesDismissed] = useState(false);
    const [savesBusy, setSavesBusy] = useState(false);
    const [savesMessage, setSavesMessage] = useState("");
    const [savesMessageError, setSavesMessageError] = useState(false);
    const [achievementsDismissed, setAchievementsDismissed] = useState(false);
    const [achievementsBusy, setAchievementsBusy] = useState(false);
    const [achievementsMessage, setAchievementsMessage] = useState("");
    const [achievementsMessageError, setAchievementsMessageError] = useState(false);
    // 0.9.20: the grouped list's toolbar. Nothing is persisted; the appid effect
    // below returns a different game to the default view.
    const [filter, setFilter] = useState<AchievementFilter>("all");
    const [sort, setSort] = useState<AchievementSort>("default");
    // The filter/sort pair an expansion belongs to; changing either collapses the
    // list because the key no longer matches (no effect needed).
    const [expandedKey, setExpandedKey] = useState("");
    const [fixDismissed, setFixDismissed] = useState(false);
    // #27: the plugin's own copy can be written back to the Goldberg store.
    const [restoreBusy, setRestoreBusy] = useState(false);
    const [restoreMessage, setRestoreMessage] = useState("");
    const [restoreMessageError, setRestoreMessageError] = useState(false);
    const fixStageRef = useRef(fixStage);
    fixStageRef.current = fixStage;
    const [probeTick, setProbeTick] = useState(0);
    const fixProbedRef = useRef<string>("");

    useEffect(() => subscribeToRoute(setAppid), []);

    // Panel and shared labels follow the Steam client language, not the API setting.
    const strings = useAchievementPanelStrings();
    const ui = useUiStrings();
    const language = useClientLanguage();

    const storedMapping: Mapping | null = appid !== null ? mappingTable[String(appid)] ?? null : null;
    const steamAppId = storedMapping ? storedMapping.steamAppId : null;

    // A3-2: the load reads the config through this ref, so only the primitive key
    // below decides whether it runs again. A display-only setting (hidden
    // achievements, toasts, sound) or an unrelated mapping write no longer clears
    // the view and repeats the whole load.
    const configRef = useRef(config);
    configRef.current = config;
    const loadKey = achievementsLoadKey({ appid, steamAppId, refresh, config });

    useEffect(() => {
        if (appid === null || !isShortcut(appid)) {
            setView(null);
            setLoading(false);
            setFatal(false);
            return (): void => undefined;
        }

        let cancelled = false;
        setView(null);
        setFatal(false);

        if (steamAppId === null) {
            setLoading(true);
            void (async () => {
                try {
                    const resolved = await resolveShortcut({ appid, name: getAppName(appid) }, configRef.current);
                    if (!cancelled && !resolved) {
                        setLoading(false);
                    }
                } catch {
                    if (!cancelled) {
                        setFatal(true);
                        setLoading(false);
                    }
                }
            })();
            return (): void => {
                cancelled = true;
            };
        }

        setLoading(true);
        void (async () => {
            try {
                const loaded = await loadAchievementsFor(steamAppId, configRef.current, appid);
                if (!cancelled) {
                    setView(loaded);
                    setLoading(false);
                }
            } catch {
                if (!cancelled) {
                    setFatal(true);
                    setLoading(false);
                }
            }
        })();

        return (): void => {
            cancelled = true;
        };
        // The key carries appid, steamAppId, refresh and every config field the
        // load reads, so it is the only dependency this effect needs.
    }, [loadKey]);

    const declineFix = (): void => {
        setFixDismissed(true);
        setFixProbe(null);
        setFixStage("idle");
        if (appid !== null) {
            rememberEmulatorFix(appid, "declined");
        }
    };

    const overlayExe = appid !== null ? getShortcutExe(appid) : "";
    const dx12 = overlayIsDx12(overlayState);
    const loaderKind = overlayLoaderKind(overlayState);
    const loaderReason = overlayLoaderBlockedReason(overlayState);
    const loaderBlocked = loaderKind === "blocked";
    const canMigrate = overlayCanMigrate(overlayState);
    const saves = overlayState?.saves;
    const sourceStore = saves?.sources.find((store) => store.files > 0) ?? null;
    const showSaveOffer =
        canMigrate &&
        sourceStore !== null &&
        !savesDismissed &&
        (saves?.target?.files ?? 0) < sourceStore.files;
    const achievementStore = overlayState?.achievements;
    const showAchievementOffer =
        canMigrate &&
        achievementStore !== undefined &&
        achievementStore.entries > 0 &&
        ["rune", "codex", "gse"].includes(achievementStore.source) &&
        !achievementsDismissed;

    const installInGame = async (): Promise<void> => {
        if (!overlayExe || appid === null || steamAppId === null) {
            return;
        }
        const runAppid = appid;
        setOverlayBusy(true);
        const result = await installOverlay({
            exePath: overlayExe,
            appid,
            steamAppId,
            gameName: getAppName(appid),
            language,
            sound: config.toastSound,
        });
        // The panel outlives a navigation: an answer for a game that is no longer
        // open must not paint onto the next game's card.
        if (!stillOn(runAppid, currentAppId())) {
            return;
        }
        setOverlayBusy(false);
        if (result.ok) {
            setOverlayMessageError(false);
            setOverlayMessage(ui.overlayInstalled);
            const nextState = await overlayStatus(overlayExe, steamAppId);
            if (!stillOn(runAppid, currentAppId())) {
                return;
            }
            setOverlayState(nextState);
        } else {
            setOverlayMessageError(true);
            setOverlayMessage(ui.overlayFailed);
        }
    };

    const removeInGame = async (): Promise<void> => {
        if (!overlayExe) {
            return;
        }
        const runAppid = appid;
        setOverlayBusy(true);
        const removed = await removeOverlay(overlayExe);
        if (!stillOn(runAppid, currentAppId())) {
            return;
        }
        setOverlayBusy(false);
        setOverlayMessageError(!removed);
        setOverlayMessage(removed ? "" : ui.overlayFailed);
        const nextState = await overlayStatus(overlayExe, steamAppId);
        if (!stillOn(runAppid, currentAppId())) {
            return;
        }
        setOverlayState(nextState);
    };

    const testInGame = async (): Promise<void> => {
        if (!overlayExe) {
            return;
        }
        const runAppid = appid;
        const ok = await testOverlay(overlayExe);
        if (!stillOn(runAppid, currentAppId())) {
            return;
        }
        setOverlayMessageError(!ok);
        setOverlayMessage(ok ? ui.overlayTestSent : ui.overlayFailed);
    };

    const checkOverlayAgain = (): void => {
        setOverlayMessage("");
        setOverlayMessageError(false);
        setProbeTick((value) => value + 1);
    };

    const toggleOverlayCard = (hidden: boolean): void => {
        setOverlayCardHidden(hidden);
        saveOverlayCardHidden(hidden);
    };

    const copySaves = async (): Promise<void> => {
        if (!overlayExe || steamAppId === null || !sourceStore) {
            return;
        }
        const runAppid = appid;
        setSavesBusy(true);
        const result = await migrateOverlaySaves(overlayExe, steamAppId, sourceStore.key);
        if (!stillOn(runAppid, currentAppId())) {
            return;
        }
        setSavesBusy(false);
        if (result.ok) {
            setSavesMessageError(false);
            setSavesMessage(ui.overlaySavesCopied(result.copied ?? 0));
            const nextState = await overlayStatus(overlayExe, steamAppId);
            if (!stillOn(runAppid, currentAppId())) {
                return;
            }
            setOverlayState(nextState);
        } else {
            setSavesMessageError(true);
            setSavesMessage(ui.overlaySavesFailed);
        }
    };

    const migrateAchievements = async (): Promise<void> => {
        if (!overlayExe || steamAppId === null || !achievementStore) {
            return;
        }
        const runAppid = appid;
        setAchievementsBusy(true);
        const result = await migrateOverlayAchievements(overlayExe, steamAppId, achievementStore.source);
        if (!stillOn(runAppid, currentAppId())) {
            return;
        }
        setAchievementsBusy(false);
        if (result.ok) {
            setAchievementsMessageError(false);
            setAchievementsMessage(ui.overlayAchievementsCopied(result.migrated ?? 0));
            const nextState = await overlayStatus(overlayExe, steamAppId);
            if (!stillOn(runAppid, currentAppId())) {
                return;
            }
            setOverlayState(nextState);
        } else {
            setAchievementsMessageError(true);
            setAchievementsMessage(ui.overlayAchievementsFailed);
        }
    };

    const restoreProgress = async (): Promise<void> => {
        if (appid === null) {
            return;
        }
        const runAppid = appid;
        setRestoreBusy(true);
        setRestoreMessage("");
        const result = await restoreToGoldberg(appid, steamAppId);
        if (!stillOn(runAppid, currentAppId())) {
            return;
        }
        setRestoreBusy(false);
        if (result.ok) {
            setRestoreMessageError(false);
            setRestoreMessage(ui.dataRestored(result.entries));
            // Re-read the store so the panel stops claiming a plugin copy.
            setRefresh((value) => value + 1);
        } else {
            setRestoreMessageError(true);
            setRestoreMessage(ui.dataRestoreFailed(result.reason));
        }
    };

    const confirmFix = async (): Promise<void> => {
        if (!fixProbe?.exePath || !view || appid === null) {
            return;
        }
        // The panel outlives a navigation. Write only when the open page and the
        // launch path still belong to the shortcut this offer was made for;
        // otherwise a stale offer would write into the previous game's folder.
        const liveAppid = currentAppId();
        if (liveAppid !== null && liveAppid !== appid) {
            setAppid(liveAppid);
            setFixProbe(null);
            setFixStage("idle");
            setFixMessage(strings.fixStalePath);
            return;
        }
        const liveExe = getShortcutExe(appid);
        if (!liveExe || liveExe.toLowerCase() !== fixProbe.exePath.toLowerCase()) {
            setFixProbe(null);
            setFixStage("idle");
            setFixMessage(strings.fixStalePath);
            setProbeTick((value) => value + 1);
            return;
        }
        setFixStage("working");
        const runAppid = appid;
        const result = await writeEmulatorSchema(fixProbe.exePath, view.achievements);
        // The panel outlives a navigation: the answer belongs to the shortcut this
        // offer was made for, so a late "schema written" - or its failure, which
        // also ends the busy stage - must not paint onto the next game's card.
        if (!stillOn(runAppid, currentAppId())) {
            return;
        }
        if (result.ok) {
            rememberEmulatorFix(appid, "done");
            info("emulator fix wrote schema", result.path || fixProbe.exePath);
            setFixStage("done");
            setFixMessage(result.wrote ? strings.fixDone(result.count ?? view.achievements.length) : strings.fixExists);
        } else {
            setFixStage("error");
            setFixMessage(strings.fixFailed);
        }
    };

    // Live toasts while this shortcut page is open; the watcher diffs the store file.
    useUnlockWatcher({
        appid,
        steamAppId,
        shortcutAppId: appid,
        gameName: appid !== null ? getAppName(appid) : "",
        view,
        enabled: Boolean(config.readEmulatorStores) && Boolean(config.showUnlockToasts),
        onRefresh: () => setRefresh((value) => value + 1),
    });

    const achievementCount = view?.achievements.length ?? 0;
    const progressSource = view?.progressSource ?? null;
    const localSource = view?.localStore?.source ?? "";

    // A different shortcut starts with a clean offer.
    useEffect(() => {
        setFixProbe(null);
        setProbeInfo(null);
        setFixStage("idle");
        setFixMessage("");
        setOverlayMessage("");
        setOverlayMessageError(false);
        // A pending action of the previous game must not leave the new panel
        // disabled: its own late answer is dropped by the stillOn() guard.
        setOverlayBusy(false);
        setSavesDismissed(false);
        setSavesMessage("");
        setSavesMessageError(false);
        setSavesBusy(false);
        setAchievementsDismissed(false);
        setAchievementsMessage("");
        setAchievementsMessageError(false);
        setAchievementsBusy(false);
        setFilter("all");
        setSort("default");
        setExpandedKey("");
        setFixDismissed(false);
        setRestoreBusy(false);
        setRestoreMessage("");
        setRestoreMessageError(false);
        fixProbedRef.current = "";
    }, [appid]);

    // The in-game overlay state depends only on the game folder, not on progress.
    useEffect(() => {
        if (!overlayExe) {
            setOverlayState(null);
            return (): void => undefined;
        }
        let cancelled = false;
        void overlayStatus(overlayExe, steamAppId).then((state) => {
            if (!cancelled) {
                setOverlayState(state);
            }
        });
        return (): void => {
            cancelled = true;
        };
    }, [overlayExe, steamAppId, probeTick]);

    // The toast draws achievement art from the Steam CDN. The plugin only hands
    // the URLs to the backend; the overlay downloads and caches the images.
    const iconsSyncRef = useRef<number | null>(null);
    useEffect(() => {
        if (appid === null || !overlayExe || steamAppId === null) {
            return;
        }
        if (!overlayState?.installed || !view || view.achievements.length === 0 || !view.hasApiKey) {
            return;
        }
        if (iconsSyncRef.current === appid) {
            return;
        }
        iconsSyncRef.current = appid;
        void (async () => {
            const result = await syncOverlayIcons(overlayExe, steamAppId, view.achievements);
            if (!result.ok || result.count <= 0 || !stillOn(appid, currentAppId())) {
                return;
            }
            const nextState = await overlayStatus(overlayExe, steamAppId);
            if (!stillOn(appid, currentAppId())) {
                return;
            }
            setOverlayState(nextState);
        })();
    }, [appid, overlayExe, steamAppId, overlayState?.installed, view]);

    // The settings panel can clear the decisions; re-probe immediately when that happens.
    useEffect(() => {
        const handler = (): void => {
            fixProbedRef.current = "";
            setProbeTick((value) => value + 1);
        };
        window.addEventListener(EMULATOR_FIXES_EVENT, handler);
        return (): void => {
            window.removeEventListener(EMULATOR_FIXES_EVENT, handler);
        };
    }, []);

    // Files can be deleted or restored while the page stays open; re-check every 15 s.
    useEffect(() => {
        const timer = setInterval(() => setProbeTick((value) => value + 1), 15000);
        return (): void => {
            clearInterval(timer);
        };
    }, []);

    // Offer the emulator schema fix once per game. Nothing is written before consent.
    useEffect(() => {
        if (!config.readEmulatorStores || appid === null || steamAppId === null || steamAppId === appid) {
            return undefined;
        }
        if (achievementCount === 0) {
            return undefined;
        }
        if (getEmulatorFixDecision(appid) === "declined") {
            return undefined;
        }
        const key = appid + ":" + steamAppId + ":" + probeTick;
        if (fixProbedRef.current === key) {
            return undefined;
        }
        const exe = getShortcutExe(appid);
        if (!exe) {
            debugLog("emulator fix: no launch path", appid);
            return undefined;
        }
        fixProbedRef.current = key;
        let cancelled = false;
        void probeEmulatorFix(appid, steamAppId, exe).then((result) => {
            if (cancelled || !result || !result.ok) {
                debugLog("emulator fix probe failed", result ? result.reason : "no answer");
                return;
            }
            // A probe that answered for another path is not this game's offer.
            if (result.exePath && result.exePath.toLowerCase() !== exe.toLowerCase()) {
                debugLog("emulator fix: probe answered for another path", result.exePath);
                setFixProbe(null);
                return;
            }
            setProbeInfo(result);
            // The offer is about the missing achievement schema; AppID and saves stay untouched.
            // A stored "done" must not hide the offer after the user deletes the file again.
            if (!result.schemaExists) {
                // A deleted schema must bring the offer back even after a stored "done".
                setFixStage((stage) => (stage === "done" ? "idle" : stage));
                // Only offer the write when the folder or a store proves an emulator
                // setup: a legit Steam game with a private profile also shows no progress.
                // The backend already decided: it knows the emulator kind (RUNE,
                // CODEX and GOG must not be offered a schema) and whether the
                // folder proves an emulator setup at all.
                setFixProbe(result.suggested === true ? result : null);
            } else if (fixStageRef.current !== "done" && fixStageRef.current !== "working") {
                // The schema exists now (written by hand or by an earlier fix): drop the offer.
                // The "done" message of an accepted write must stay visible.
                setFixProbe(null);
            }
        });
        return (): void => {
            cancelled = true;
        };
    }, [appid, steamAppId, achievementCount, progressSource, localSource, probeTick, config.readEmulatorStores]);

    if (appid === null || !isShortcut(appid) || !storedMapping) {
        return null;
    }

    const styles = getSteamAchievementStyles();
    const section = styles.section;
    const achievementStyles = styles.achievement;

    const retry = (): void => setRefresh((value) => value + 1);
    const openAll = (): void => openAchievementsPage(appid);
    // The panel has no search; a filter can still match nothing.
    const resetList = (): void => {
        setFilter("all");
        setSort("default");
        setExpandedKey("");
    };

    const message = (text: string, action?: JSX.Element, tone: "muted" | "danger" = "muted"): JSX.Element => (
        <div
            className="scn-panel-enter"
            style={{
                display: "flex",
                alignItems: "center",
                gap: SPACE.sm,
                color: tone === "danger" ? DANGER : MUTED,
                fontSize: TYPE.body,
            }}
        >
            <span style={{ flex: 1 }}>{text}</span>
            {action ?? null}
        </div>
    );

    const retryLink = <PanelAction label={strings.retry} onActivate={retry} />;

    if (loading && !view) {
        return (
            <Section strings={strings}>
                <div
                    className="scn-panel-enter"
                    style={{ display: "flex", alignItems: "center", gap: SPACE.sm, color: MUTED, fontSize: TYPE.body }}
                >
                    <Spinner style={{ width: 16, height: 16 }} /> {strings.loading}
                </div>
            </Section>
        );
    }

    if (fatal || (!view && !loading)) {
        return <Section strings={strings}>{message(strings.error, retryLink, "danger")}</Section>;
    }

    if (!view) {
        return null;
    }

    if (!view.hasApiKey) {
        return <Section strings={strings}>{message(strings.noKey)}</Section>;
    }

    const total = view.achievements.length;
    if (total === 0) {
        if (view.listError) {
            return <Section strings={strings}>{message(strings.error, retryLink, "danger")}</Section>;
        }
        return null;
    }

    const progressKnown = view.progressSource !== null;
    const totals = achievementTotals(view.achievements);
    // The expansion belongs to one filter/sort pair; changing either resets it
    // without an effect, because the key no longer matches.
    const listKey = filter + "|" + sort;
    const expanded = expandedKey === listKey;
    const list = buildAchievementList(view.achievements, {
        filter,
        sort,
        query: "",
        showHidden: config.showHiddenAchievements,
        hiddenLabel: strings.hidden,
        progressKnown,
        language,
    });
    // Rows the collapsed list withholds; the action's label is the exact count.
    const hiddenRows = list.groups.reduce(
        (sum, group) => sum + Math.max(0, group.items.length - PANEL_GROUP_LIMIT),
        0,
    );
    const filterChoices = availableFilters(progressKnown, totals.rarityKnown > 0).map((value) => ({
        data: value,
        label: filterLabel(value, ui),
    }));
    const sortChoices = availableSorts(progressKnown).map((value) => ({
        data: value,
        label: sortLabel(value, ui),
    }));
    const source = view.progressSource;
    const listOnly = source === null;
    // #27: progress read from the plugin's own copy instead of the emulator file.
    const pluginCopy = source === "plugin" ? view.localStore : null;
    // The restore writes into the running emulator's store, so the label names
    // that emulator: the overlay status knows it, the copy's source is the
    // fallback when the status has not answered yet.
    const restoreEmulator = emulatorLabel(overlayState?.emulator || localSource || "");
    const percent = Math.max(0, Math.min(100, Math.round((totals.earned / totals.total) * 100)));

    // One honest line for an empty progress card: no emulator, RUNE-managed or
    // an emulator whose store the game has not written yet.
    const fixHint = ((): string => {
        if (!probeInfo || !probeInfo.ok) {
            return "";
        }
        if ((probeInfo.storeEntries ?? 0) > 0) {
            return "";
        }
        const kind = (probeInfo.emulatorType || "").toLowerCase();
        if (kind === "rune" || kind === "codex") {
            return strings.fixRuneManaged(kind.toUpperCase());
        }
        if (!probeInfo.dllExists || kind === "gog") {
            return strings.fixNoEmulator;
        }
        return strings.fixStoreEmpty;
    })();

    return (
        <Section strings={strings}>
            <div className="scn-panel-enter">
                {fixProbe && !fixDismissed ? (
                    <div
                        style={{
                            border: BORDER_SOFT,
                            borderLeft: "3px solid " + GOLD,
                            background: SURFACE_GLASS,
                            borderRadius: RADIUS_CARD,
                            padding: SPACE.md,
                            marginBottom: SPACE.sm,
                        }}
                    >
                        {fixStage === "idle" ? (
                            <>
                                <div style={{ color: GOLD, fontSize: TYPE.body, fontWeight: 600 }}>
                                    {strings.fixTitle}
                                </div>
                                <div style={{ color: MUTED, fontSize: TYPE.meta, lineHeight: "15px", margin: "4px 0 8px" }}>
                                    {strings.fixBody}
                                </div>
                                <div style={{ display: "flex", gap: SPACE.sm, alignItems: "center", flexWrap: "wrap" }}>
                                    <PanelAction
                                        label={strings.fixAction}
                                        onActivate={() => setFixStage("confirm")}
                                    />
                                    <PanelAction label={strings.fixDecline} tone="muted" onActivate={declineFix} />
                                </div>
                            </>
                        ) : fixStage === "confirm" ? (
                            <>
                                <div style={{ color: TEXT, fontSize: TYPE.meta, lineHeight: "16px", marginBottom: SPACE.sm }}>
                                    {strings.fixConfirmBody(fixProbe.schemaPath || "", achievementCount)}
                                </div>
                                <div style={{ display: "flex", gap: SPACE.sm }}>
                                    <DialogButton onClick={() => void confirmFix()}>{strings.fixConfirm}</DialogButton>
                                    <DialogButton onClick={() => setFixStage("idle")}>{strings.fixCancel}</DialogButton>
                                </div>
                            </>
                        ) : fixStage === "working" ? (
                            <div style={{ display: "flex", alignItems: "center", gap: SPACE.sm, color: MUTED, fontSize: TYPE.body }}>
                                <Spinner style={{ width: 16, height: 16 }} /> {strings.loading}
                            </div>
                        ) : (
                            <div style={{ color: fixStage === "done" ? SUCCESS : DANGER, fontSize: TYPE.body }}>
                                {fixMessage}
                            </div>
                        )}
                    </div>
                ) : null}

                {!fixProbe && !fixDismissed && fixHint ? (
                    <div style={{ color: MUTED, fontSize: TYPE.meta, lineHeight: "15px", marginBottom: SPACE.sm }}>
                        {fixHint}
                    </div>
                ) : null}

                {listOnly ? (
                    <div style={{ color: MUTED, fontSize: TYPE.body, marginBottom: SPACE.sm }}>{strings.listOnly}</div>
                ) : (
                    <div
                        className={cn(
                            section.Highlight,
                            achievementStyles.HighlightDiv,
                            "scn-card",
                            "scn-card--highlight",
                            "scn-reveal",
                        )}
                        style={{
                            background: SUMMARY_GRADIENT,
                            border: BORDER_SOFT,
                            borderRadius: RADIUS_CARD,
                            boxShadow: HIGHLIGHT,
                            padding: SPACE.md,
                            marginBottom: SPACE.sm,
                            color: TEXT,
                        }}
                    >
                        <div style={{ display: "flex", alignItems: "baseline", gap: SPACE.sm, flexWrap: "wrap" }}>
                            <span
                                title={strings.unlocked(totals.earned, totals.total, percent)}
                                style={{ color: HEADING, fontSize: TYPE.section, fontWeight: 700, lineHeight: 1.2 }}
                            >
                                {totals.earned} / {totals.total}
                            </span>
                            <span style={{ color: MUTED, fontSize: TYPE.meta, marginLeft: "auto" }}>{percent}%</span>
                            {totals.rareEarned > 0 ? (
                                <span className="scn-chip scn-chip--gold">{strings.rare(totals.rareEarned)}</span>
                            ) : null}
                        </div>
                        <div className="scn-progress" style={{ marginTop: SPACE.sm }}>
                            <div className="scn-progress__fill" style={{ width: percent + "%" }} />
                        </div>
                        {source === "emulator" && view.localStore ? (
                            <div style={{ color: GOLD, fontSize: TYPE.caption, marginTop: SPACE.xs }}>
                                {strings.local(ui.sourceLabel(view.localStore.source))}
                            </div>
                        ) : null}
                        {source === "plugin" ? (
                            <div
                                style={{
                                    display: "flex",
                                    alignItems: "baseline",
                                    gap: SPACE.xs,
                                    flexWrap: "wrap",
                                    marginTop: SPACE.xs,
                                }}
                            >
                                <span className="scn-chip scn-chip--gold">{ui.pluginCopyBadge}</span>
                                {view.localStore?.updated ? (
                                    <span style={{ color: MUTED, fontSize: TYPE.caption }}>
                                        {ui.pluginCopyUpdated(ui.date(view.localStore.updated))}
                                    </span>
                                ) : null}
                            </div>
                        ) : null}
                        {totals.earned === totals.total ? (
                            <div style={{ color: GOLD, fontSize: TYPE.caption, marginTop: SPACE.xs }}>
                                {strings.allUnlocked(totals.total)}
                            </div>
                        ) : null}
                    </div>
                )}

                <div
                    style={{
                        display: "flex",
                        flexWrap: "wrap",
                        alignItems: "flex-start",
                        gap: SPACE.sm,
                        marginBottom: SPACE.sm,
                    }}
                >
                    {filterChoices.length > 1 ? (
                        <PanelSelect
                            label={ui.achievementsFilterLabel}
                            value={filter}
                            options={filterChoices}
                            onChange={setFilter}
                        />
                    ) : null}
                    <PanelSelect
                        label={ui.achievementsSortLabel}
                        value={sort}
                        options={sortChoices}
                        onChange={setSort}
                    />
                </div>

                {hiddenRows > 0 ? (
                    <div style={{ marginBottom: SPACE.sm }}>
                        <PanelAction
                            label={expanded ? ui.achievementsShowLess : ui.achievementsShowAll(hiddenRows)}
                            onActivate={() => setExpandedKey(expanded ? "" : listKey)}
                        />
                    </div>
                ) : null}

                {list.groups.map((group) => {
                    const rows = expanded ? group.items : group.items.slice(0, PANEL_GROUP_LIMIT);
                    return (
                        <div key={group.key}>
                            <div className="scn-ach-group">{groupLabel(group.key, group.items.length, ui)}</div>
                            {rows.map((achievement, index) => {
                                const concealed = isConcealed(achievement, config.showHiddenAchievements);
                                const name = concealed ? strings.hidden : achievement.displayName;
                                // A proven source means earned/locked; the icon picks the normal
                                // art for earned and the gray one for locked.
                                const iconState =
                                    progressKnown && achievement.unlocked !== null ? "locked" : "neutral";
                                return (
                                    <Focusable
                                        key={achievement.apiname}
                                        role="link"
                                        aria-label={name}
                                        className="scn-row scn-ach-row scn-reveal"
                                        onActivate={openAll}
                                        onClick={openAll}
                                        style={
                                            {
                                                "--scn-index": Math.min(index, 8),
                                                cursor: "pointer",
                                            } as CSSProperties
                                        }
                                    >
                                        <AchievementIcon
                                            achievement={achievement}
                                            size={ROW_ICON_SIZE}
                                            state={iconState}
                                            showHidden={config.showHiddenAchievements}
                                            labels={strings}
                                        />
                                        <div style={{ minWidth: 0, flex: 1 }}>
                                            <div className="scn-ach-row__title">{name}</div>
                                            <div className="scn-ach-row__desc">
                                                {concealed ? "" : achievement.description}
                                            </div>
                                            <div className="scn-ach-row__meta">
                                                {isRare(achievement) ? (
                                                    <span className="scn-chip scn-chip--gold">
                                                        {ui.achievementsRareBadge}
                                                    </span>
                                                ) : null}
                                                {achievement.globalPercent !== undefined ? (
                                                    <span>{ui.ofPlayers(achievement.globalPercent)}</span>
                                                ) : null}
                                                {achievement.unlocked === true && achievement.unlockTime ? (
                                                    <span>{ui.unlockedOn(ui.dateTime(achievement.unlockTime))}</span>
                                                ) : null}
                                            </div>
                                        </div>
                                    </Focusable>
                                );
                            })}
                        </div>
                    );
                })}

                {list.shown === 0 ? (
                    <div
                        style={{
                            display: "flex",
                            alignItems: "center",
                            gap: SPACE.sm,
                            flexWrap: "wrap",
                            marginBottom: SPACE.sm,
                        }}
                    >
                        <span style={{ flex: 1, minWidth: 140, color: MUTED, fontSize: TYPE.body }}>
                            {ui.achievementsNoMatch}
                        </span>
                        <PanelAction label={ui.achievementsResetFilters} onActivate={resetList} />
                    </div>
                ) : null}



                {pluginCopy ? (
                    <div
                        style={{
                            border: BORDER_SOFT,
                            borderLeft: "3px solid " + GOLD,
                            background: SURFACE_GLASS,
                            borderRadius: RADIUS_CARD,
                            padding: SPACE.sm,
                            marginBottom: SPACE.sm,
                        }}
                    >
                        <div style={{ color: GOLD, fontSize: TYPE.meta, lineHeight: "15px" }}>
                            {ui.dataRestoreHint(restoreEmulator)}
                        </div>
                        <div
                            style={{
                                display: "flex",
                                gap: SPACE.sm,
                                alignItems: "center",
                                marginTop: SPACE.xs,
                                flexWrap: "wrap",
                            }}
                        >
                            {restoreBusy ? (
                                <Spinner style={{ width: 14, height: 14 }} />
                            ) : (
                                <PanelAction
                                    label={ui.dataRestore(restoreEmulator)}
                                    onActivate={() => void restoreProgress()}
                                />
                            )}
                        </div>
                        {restoreMessage ? (
                            <div style={{ color: restoreMessageError ? DANGER : SUCCESS, marginTop: SPACE.xs }}>
                                {restoreMessage}
                            </div>
                        ) : null}
                    </div>
                ) : null}

                {overlayExe && overlayCardHidden ? (
                    <div
                        style={{
                            display: "flex",
                            alignItems: "center",
                            gap: SPACE.sm,
                            marginBottom: SPACE.sm,
                            color: MUTED,
                            fontSize: TYPE.meta,
                            lineHeight: "16px",
                        }}
                    >
                        <span style={{ flex: 1, minWidth: 120 }}>{ui.overlayTitle}</span>
                        <PanelAction tone="muted" label={ui.overlayShow} onActivate={() => toggleOverlayCard(false)} />
                    </div>
                ) : null}

                {overlayExe && !overlayCardHidden ? (
                    <div
                        style={{
                            marginBottom: SPACE.sm,
                            border: BORDER_SOFT,
                            borderLeft: "3px solid " + ACCENT,
                            background: SURFACE_GLASS,
                            borderRadius: RADIUS_CARD,
                            padding: SPACE.md,
                            color: MUTED,
                            fontSize: TYPE.meta,
                            lineHeight: "16px",
                        }}
                    >
                        {loaderBlocked ? (
                            <>
                                <div style={{ color: GOLD, fontWeight: 600 }}>
                                    {loaderReason === "dxgi-conflict"
                                        ? ui.overlayLoaderConflict
                                        : loaderReason === "not-64-bit"
                                          ? ui.overlayLoaderNot64
                                          : loaderReason === "plugin-loader-missing"
                                            ? ui.overlayLoaderMissing
                                            : overlayState?.installed
                                              ? ui.overlayInstalledBlocked
                                              : ui.overlayRegularGse}
                                </div>
                                {loaderReason === "" ? (
                                    <div style={{ color: GOLD, marginTop: SPACE.xs }}>{ui.overlayGseHint}</div>
                                ) : null}
                                <div
                                    style={{
                                        display: "flex",
                                        gap: SPACE.sm,
                                        flexWrap: "wrap",
                                        alignItems: "center",
                                        marginTop: SPACE.sm,
                                    }}
                                >
                                    <PanelAction
                                        role="link"
                                        label={ui.overlayDownloadGse}
                                        onActivate={() => openExternal(GOLDBERG_URL)}
                                    />
                                    <PanelAction label={ui.overlayCheckAgain} onActivate={checkOverlayAgain} />
                                    {overlayState?.installed ? (
                                        <PanelAction
                                            tone="muted"
                                            label={ui.overlayRemove}
                                            onActivate={() => void removeInGame()}
                                        />
                                    ) : null}
                                    <PanelAction
                                        tone="muted"
                                        label={ui.overlayHide}
                                        onActivate={() => toggleOverlayCard(true)}
                                    />
                                </div>
                                {overlayMessage ? (
                                    <div style={{ color: DANGER, marginTop: SPACE.xs }}>{overlayMessage}</div>
                                ) : null}
                            </>
                        ) : (
                            <>
                                <div style={{ display: "flex", alignItems: "center", gap: SPACE.sm, flexWrap: "wrap" }}>
                                    <span style={{ flex: 1, minWidth: 140 }}>
                                        {overlayState?.installed ? ui.overlayInstalled : ui.overlayBody}
                                    </span>
                                    {overlayBusy ? (
                                        <Spinner style={{ width: 14, height: 14 }} />
                                    ) : overlayState?.installed ? (
                                        <>
                                            <PanelAction label={ui.overlayTest} onActivate={() => void testInGame()} />
                                            <PanelAction
                                                tone="muted"
                                                label={ui.overlayRemove}
                                                onActivate={() => void removeInGame()}
                                            />
                                            <PanelAction
                                                tone="muted"
                                                label={ui.overlayHide}
                                                onActivate={() => toggleOverlayCard(true)}
                                            />
                                        </>
                                    ) : (
                                        <PanelAction label={ui.overlayInstall} onActivate={() => void installInGame()} />
                                    )}
                                </div>
                                {overlayMessage ? (
                                    <div
                                        style={{
                                            color: overlayMessageError ? DANGER : SUCCESS,
                                            marginTop: SPACE.xs,
                                        }}
                                    >
                                        {overlayMessage}
                                    </div>
                                ) : null}
                                {overlayState?.icons && overlayState.icons.count > 0 ? (
                                    <div style={{ color: FAINT, marginTop: SPACE.xs }}>
                                        {ui.overlayIconsCount(overlayState.icons.count)}
                                    </div>
                                ) : null}
                                {loaderKind === "dxgi" ? (
                                    <div style={{ color: FAINT, marginTop: SPACE.sm }}>{ui.overlayLoaderHint}</div>
                                ) : null}
                                {showSaveOffer && sourceStore ? (
                                    <div
                                        style={{
                                            border: BORDER_SOFT,
                                            borderLeft: "3px solid " + GOLD,
                                            background: SURFACE_GLASS,
                                            borderRadius: RADIUS_CARD,
                                            padding: SPACE.sm,
                                            marginTop: SPACE.sm,
                                        }}
                                    >
                                        <div style={{ color: GOLD, fontSize: TYPE.meta, lineHeight: "15px" }}>
                                            {ui.overlaySavesFound(ui.sourceLabel(sourceStore.key), sourceStore.files)}
                                        </div>
                                        <div
                                            style={{
                                                display: "flex",
                                                gap: SPACE.sm,
                                                alignItems: "center",
                                                marginTop: SPACE.xs,
                                                flexWrap: "wrap",
                                            }}
                                        >
                                            {savesBusy ? (
                                                <Spinner style={{ width: 14, height: 14 }} />
                                            ) : (
                                                <>
                                                    <PanelAction
                                                        label={ui.overlaySavesCopy}
                                                        onActivate={() => void copySaves()}
                                                    />
                                                    <PanelAction
                                                        tone="muted"
                                                        label={ui.overlaySavesDismiss}
                                                        onActivate={() => setSavesDismissed(true)}
                                                    />
                                                </>
                                            )}
                                        </div>
                                        {savesMessage ? (
                                            <div
                                                style={{
                                                    color: savesMessageError ? DANGER : SUCCESS,
                                                    marginTop: SPACE.xs,
                                                }}
                                            >
                                                {savesMessage}
                                            </div>
                                        ) : null}
                                    </div>
                                ) : null}
                                {showAchievementOffer && achievementStore ? (
                                    <div
                                        style={{
                                            border: BORDER_SOFT,
                                            borderLeft: "3px solid " + GOLD,
                                            background: SURFACE_GLASS,
                                            borderRadius: RADIUS_CARD,
                                            padding: SPACE.sm,
                                            marginTop: SPACE.sm,
                                        }}
                                    >
                                        <div style={{ color: GOLD, fontSize: TYPE.meta, lineHeight: "15px" }}>
                                            {ui.overlayAchievementsFound(
                                                ui.sourceLabel(achievementStore.source),
                                                achievementStore.entries,
                                            )}
                                        </div>
                                        <div
                                            style={{
                                                display: "flex",
                                                gap: SPACE.sm,
                                                alignItems: "center",
                                                marginTop: SPACE.xs,
                                                flexWrap: "wrap",
                                            }}
                                        >
                                            {achievementsBusy ? (
                                                <Spinner style={{ width: 14, height: 14 }} />
                                            ) : (
                                                <>
                                                    <PanelAction
                                                        label={ui.overlayAchievementsCopy}
                                                        onActivate={() => void migrateAchievements()}
                                                    />
                                                    <PanelAction
                                                        tone="muted"
                                                        label={ui.overlaySavesDismiss}
                                                        onActivate={() => setAchievementsDismissed(true)}
                                                    />
                                                </>
                                            )}
                                        </div>
                                        {achievementsMessage ? (
                                            <div
                                                style={{
                                                    color: achievementsMessageError ? DANGER : SUCCESS,
                                                    marginTop: SPACE.xs,
                                                }}
                                            >
                                                {achievementsMessage}
                                            </div>
                                        ) : null}
                                    </div>
                                ) : null}
                            </>
                        )}
                        {!dx12 ? (
                            <div style={{ color: FAINT, marginTop: SPACE.sm }}>{ui.overlayRendererLimit}</div>
                        ) : null}
                    </div>
                ) : null}



                <div
                    className={section.ButtonContainer}
                    style={!section.ButtonContainer ? { display: "flex", justifyContent: "flex-start" } : undefined}
                >
                    <PanelAction label={strings.viewAll} onActivate={openAll} />
                </div>
            </div>
        </Section>
    );
}
