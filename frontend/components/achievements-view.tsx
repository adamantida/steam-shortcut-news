import { DialogButton, Dropdown, Spinner, TextField } from "@steambrew/client";
import type { ChangeEvent, CSSProperties } from "react";
import { useEffect, useMemo, useState } from "react";
import {
    availableFilters,
    availableSorts,
    buildAchievementList,
    isRare,
    type AchievementFilter,
    type AchievementGroup,
    type AchievementSort,
} from "../core/achievement-list";
import { API_KEY_URL, openExternal } from "../core/navigation";
import type { AchievementView } from "../core/resolve";
import type { Achievement, EmulatorProgress } from "../core/steam";
import type { UiStrings } from "../core/strings";
import {
    BORDER_SOFT,
    GOLD,
    HEADING,
    MUTED,
    RADIUS_ICON,
    SPACE,
    TEXT,
    TYPE,
    errorStyle,
    panelStyle,
    progressPercent,
} from "../core/theme";
import { useClientLanguage, useUiStrings } from "../core/use-language";

const toolbarStyle: CSSProperties = {
    display: "flex",
    alignItems: "flex-end",
    gap: SPACE.sm,
    flexWrap: "wrap",
    marginTop: SPACE.md,
};

/** The two Dropdowns keep a stable width; the search field takes the rest. */
const dropdownStyle: CSSProperties = { flex: "0 1 170px", minWidth: 130 };
const searchStyle: CSSProperties = { flex: "1 1 180px", minWidth: 140 };
/** A visible caption, because "По умолчанию" alone does not say what it sorts. */
const toolbarLabelStyle: CSSProperties = {
    color: MUTED,
    fontSize: TYPE.caption,
    fontWeight: 600,
    letterSpacing: "0.6px",
    textTransform: "uppercase",
    marginBottom: 4,
};

const summaryCardStyle: CSSProperties = {
    padding: SPACE.md,
};

/**
 * The explanations under the summary are muted prose: the page shell already
 * draws the panel, so a second bordered note box would read as nested cards.
 */
const noteTextStyle: CSSProperties = {
    marginTop: SPACE.sm,
    color: MUTED,
    fontSize: TYPE.meta,
    lineHeight: 1.45,
};

const iconStyle: CSSProperties = {
    flex: "0 0 auto",
    width: 48,
    height: 48,
    boxSizing: "border-box",
    borderRadius: RADIUS_ICON,
    border: BORDER_SOFT,
    background: "rgba(0,0,0,0.25)",
    objectFit: "contain",
};

/**
 * #22: without a real progress source every entry is "unknown", not "locked".
 * Keep the normal icon but mute it; the gray icon and locked styling would read
 * as a fake "0 unlocked".
 */
const neutralIconStyle: CSSProperties = {
    ...iconStyle,
    opacity: 0.7,
};

const titleRowStyle: CSSProperties = { display: "flex", alignItems: "center", gap: 6, minWidth: 0 };
/** The title ellipsizes; the rare chip next to it keeps its own width. */
const titleStyle: CSSProperties = { flex: "0 1 auto", minWidth: 0 };

/**
 * `.scn-reveal` staggers through an inline custom property. Cap the index so a
 * 60-row list still finishes its entrance quickly.
 */
function revealStyle(index: number): CSSProperties {
    return { "--scn-index": Math.min(index, 8) } as CSSProperties;
}

/**
 * The backend's `sources` list includes the store that won (newest mtime).
 * Show the other stores once each: never repeat the primary, never repeat a label.
 */
function otherEmulatorStores(localStore: EmulatorProgress | null, ui: UiStrings): string[] {
    if (!localStore || !localStore.sources || localStore.sources.length === 0) {
        return [];
    }
    const primary = (localStore.source || "").toLowerCase();
    const seen = new Set<string>();
    const labels: string[] = [];
    for (const storeSource of localStore.sources) {
        const key = (storeSource || "").toLowerCase();
        if (!key || key === primary || seen.has(key)) {
            continue;
        }
        seen.add(key);
        labels.push(ui.sourceLabel(storeSource));
    }
    return labels;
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

function groupLabel(group: AchievementGroup, ui: UiStrings): string {
    if (group.key === "earned") {
        return ui.achievementsGroupEarned(group.items.length);
    }
    if (group.key === "locked") {
        return ui.achievementsGroupLocked(group.items.length);
    }
    return ui.achievementsGroupAll(group.items.length);
}

/** One row of Steam's achievement list: icon, name, description, stats. */
function AchievementRow(props: {
    achievement: Achievement;
    index: number;
    showHidden: boolean;
    progressKnown: boolean;
    ui: UiStrings;
}): JSX.Element {
    const { achievement, index, showHidden, progressKnown, ui } = props;
    // Hidden entries only stay concealed while locked; an unlocked one reveals its real text.
    const concealed = achievement.hidden && achievement.unlocked !== true && !showHidden;
    // #22: gray icons only when a progress source actually says the entry is locked.
    const icon = progressKnown
        ? achievement.unlocked
            ? achievement.icon
            : achievement.icongray
        : achievement.icon || achievement.icongray;
    const cellClass = progressKnown
        ? achievement.unlocked
            ? "scn-icon-cell scn-icon-cell--unlocked"
            : "scn-icon-cell scn-icon-cell--locked"
        : "scn-icon-cell";
    const percent = achievement.globalPercent;
    const unlockTime = achievement.unlocked === true ? achievement.unlockTime : undefined;
    const unlockLabel = unlockTime ? ui.unlockedOn(ui.dateTime(unlockTime)) : "";
    const iconCellStyle = progressKnown ? iconStyle : neutralIconStyle;
    // A rare row gets the aura, the animated border and the pulsing chip. The
    // wrapper deliberately skips the spinning rays: the list is long and would
    // animate too much, so the aura alone marks the row.
    const rare = isRare(achievement);
    const iconNode = icon ? (
        <img src={icon} alt="" className={cellClass} style={iconCellStyle} />
    ) : (
        <div className={cellClass} style={iconCellStyle} />
    );

    return (
        <div
            className={rare ? "scn-ach-row scn-rare-row scn-reveal" : "scn-ach-row scn-reveal"}
            style={revealStyle(index)}
        >
            {rare ? <span className="scn-rare-shimmer" aria-hidden="true" /> : null}
            {rare ? <span className="scn-rare-icon scn-rare-icon--rays">{iconNode}</span> : iconNode}
            <div style={{ flex: 1, minWidth: 0 }}>
                <div style={titleRowStyle}>
                    <div className="scn-ach-row__title" style={titleStyle}>
                        {concealed ? ui.hiddenAchievement : achievement.displayName}
                    </div>
                    {rare ? (
                        <span className="scn-chip scn-chip--gold scn-rare-badge">{ui.achievementsRareBadge}</span>
                    ) : null}
                </div>
                {/* A concealed entry never prints its real description. */}
                {concealed || !achievement.description ? null : (
                    <div className="scn-ach-row__desc">{achievement.description}</div>
                )}
            </div>
            <div className="scn-ach-row__right">
                {percent !== undefined ? <span>{ui.ofPlayers(percent)}</span> : null}
                {unlockLabel ? <span style={{ color: GOLD }}>{unlockLabel}</span> : null}
            </div>
        </div>
    );
}

/**
 * Full achievements panel for the plugin page: one summary card, a
 * filter/sort/search toolbar and Steam's earned-then-locked row groups. A
 * progress bar appears only when progressSource is non-null; ownership is
 * explained in all three states.
 */
export function AchievementsView(props: {
    view: AchievementView | null;
    loading: boolean;
    showHidden: boolean;
    onRefresh: () => void;
}): JSX.Element {
    const { view, loading, showHidden, onRefresh } = props;
    const ui = useUiStrings();
    const language = useClientLanguage();
    const [filter, setFilter] = useState<AchievementFilter>("all");
    const [sort, setSort] = useState<AchievementSort>("default");
    const [query, setQuery] = useState("");

    // A new game (or a refresh) starts from the unfiltered, unsearched list.
    useEffect(() => {
        setFilter("all");
        setSort("default");
        setQuery("");
    }, [view]);

    const progressKnown = view !== null && view.progressSource !== null;
    const list = useMemo(
        () =>
            buildAchievementList(view ? view.achievements : [], {
                filter,
                sort,
                query,
                showHidden,
                hiddenLabel: ui.hiddenAchievement,
                progressKnown,
                language,
            }),
        [view, filter, sort, query, showHidden, ui.hiddenAchievement, progressKnown, language],
    );

    if (!view) {
        return (
            <div style={panelStyle}>
                {loading ? (
                    <div style={{ display: "flex", alignItems: "center", gap: SPACE.sm }}>
                        <Spinner style={{ width: 16, height: 16 }} /> {ui.loadingAchievements}
                    </div>
                ) : (
                    <div style={{ display: "flex", gap: SPACE.sm, alignItems: "center", flexWrap: "wrap" }}>
                        <span style={{ flex: 1, minWidth: "180px" }}>{ui.achievementsUnavailableForShortcut}</span>
                        <div style={{ flex: "0 0 auto" }}>
                            <DialogButton onClick={onRefresh}>{ui.refresh}</DialogButton>
                        </div>
                    </div>
                )}
            </div>
        );
    }

    if (!view.hasApiKey && view.achievements.length === 0) {
        return (
            <div style={panelStyle}>
                <div style={{ color: HEADING, marginBottom: SPACE.xs }}>{ui.noKeyTitle}</div>
                <div>{ui.noKeyLong}</div>
                <div style={{ marginTop: 10 }}>
                    <DialogButton onClick={() => openExternal(API_KEY_URL)}>{ui.openKeyPage}</DialogButton>
                </div>
            </div>
        );
    }

    const totals = list.totals;
    const total = totals.total;
    const source = view.progressSource;
    const localStore = view.localStore;
    const otherStores = otherEmulatorStores(localStore, ui);
    // #23: source-aware ownership text; emulator progress says "no Steam progress".
    const ownedNote = ui.ownedText(view.owned, source);
    const filterOptions = availableFilters(progressKnown, totals.rarityKnown > 0).map((option) => ({
        data: option,
        label: filterLabel(option, ui),
    }));
    const sortOptions = availableSorts(progressKnown).map((option) => ({
        data: option,
        label: sortLabel(option, ui),
    }));
    const resetFilters = (): void => {
        setFilter("all");
        setSort("default");
        setQuery("");
    };
    // The summary card glows gold only when the player actually earned a rare one.
    const summaryClass =
        totals.rareEarned > 0
            ? "scn-card scn-card--highlight scn-summary-rare scn-reveal"
            : "scn-card scn-card--highlight scn-reveal";

    return (
        <div style={{ color: TEXT, fontSize: TYPE.bodyLarge, lineHeight: 1.5 }}>
            {total > 0 ? (
                <div className={summaryClass} style={{ ...summaryCardStyle, ...revealStyle(0) }}>
                    <div style={{ display: "flex", alignItems: "baseline", gap: SPACE.sm, flexWrap: "wrap" }}>
                        <span style={{ color: HEADING, fontSize: TYPE.page, fontWeight: 700, lineHeight: 1.15 }}>
                            {/* Unknown progress is not "0 earned"; it is unknown. */}
                            {progressKnown ? totals.earned : "—"}
                            <span style={{ color: MUTED, fontSize: TYPE.section, fontWeight: 600 }}> / {total}</span>
                        </span>
                        {progressKnown ? (
                            <span style={{ color: GOLD, fontSize: TYPE.title, fontWeight: 600 }}>
                                {Math.round(progressPercent(totals.earned, total))}%
                            </span>
                        ) : null}
                        {totals.rareEarned > 0 ? (
                            <span className="scn-chip scn-chip--gold scn-rare-badge" style={{ marginLeft: "auto" }}>
                                {ui.rare(totals.rareEarned)}
                            </span>
                        ) : null}
                    </div>
                    {source !== null ? (
                        <div className="scn-progress" style={{ marginTop: SPACE.sm }}>
                            <div
                                className="scn-progress__fill"
                                style={{ width: progressPercent(totals.earned, total) + "%" }}
                            />
                        </div>
                    ) : null}
                    <div style={{ marginTop: SPACE.sm, color: TEXT }}>
                        {ui.progressSummary(source, totals.earned, total)}
                    </div>
                    {source === "emulator" && localStore ? (
                        <div style={{ marginTop: SPACE.sm }}>
                            <span className="scn-chip scn-chip--gold">{ui.emulatorBadgeText(localStore.source)}</span>
                        </div>
                    ) : null}
                    {source === "plugin" ? (
                        <div style={{ marginTop: SPACE.sm }}>
                            <span className="scn-chip scn-chip--gold">{ui.pluginCopyBadge}</span>
                        </div>
                    ) : null}
                    {source === null ? (
                        <div style={{ marginTop: SPACE.sm }}>
                            <span className="scn-chip scn-chip--accent" title={ui.listOnly}>
                                {ui.listOnlyBadge}
                            </span>
                            {view.localSchema ? (
                                <span className="scn-chip scn-chip--accent" style={{ marginLeft: SPACE.xs }} title={ui.localSchemaNote}>
                                    {ui.localSchemaBadge}
                                </span>
                            ) : null}
                        </div>
                    ) : null}
                </div>
            ) : null}

            {total > 0 && ownedNote ? <div style={noteTextStyle}>{ownedNote}</div> : null}
            {total > 0 && view.localSchema ? <div style={noteTextStyle}>{ui.localSchemaNote}</div> : null}

            {total > 0 && source === "emulator" && localStore ? (
                <div style={noteTextStyle}>
                    {ui.progressFromEmulator(localStore.source)}
                    {otherStores.length > 0 ? " " + ui.otherStores(otherStores) : ""}
                </div>
            ) : null}

            {total > 0 && source === null ? (
                <div style={noteTextStyle}>
                    {view.progressError ? ui.failureText(view.progressError) : ui.progressUnavailable}
                </div>
            ) : null}

            {total > 0 ? (
                <div style={toolbarStyle}>
                    {filterOptions.length > 1 ? (
                        <div style={dropdownStyle}>
                            <div style={toolbarLabelStyle}>{ui.achievementsFilterLabel}</div>
                            <Dropdown
                                rgOptions={filterOptions}
                                selectedOption={filter}
                                menuLabel={ui.achievementsFilterLabel}
                                focusable
                                onChange={(option) => setFilter(option.data as AchievementFilter)}
                            />
                        </div>
                    ) : null}
                    <div style={dropdownStyle}>
                        <div style={toolbarLabelStyle}>{ui.achievementsSortLabel}</div>
                        <Dropdown
                            rgOptions={sortOptions}
                            selectedOption={sort}
                            menuLabel={ui.achievementsSortLabel}
                            focusable
                            onChange={(option) => setSort(option.data as AchievementSort)}
                        />
                    </div>
                    <div style={searchStyle}>
                        <TextField
                            value={query}
                            onChange={(event: ChangeEvent<HTMLInputElement>) => setQuery(event.currentTarget.value)}
                            placeholder={ui.achievementsSearchPlaceholder}
                            aria-label={ui.achievementsSearchLabel}
                        />
                    </div>
                    <div style={{ flex: "0 0 auto" }}>
                        <DialogButton className="scn-button" onClick={onRefresh} disabled={loading}>
                            {loading ? ui.loading : ui.refresh}
                        </DialogButton>
                    </div>
                </div>
            ) : null}

            {view.listError ? (
                <div
                    style={{
                        ...errorStyle,
                        display: "flex",
                        gap: SPACE.sm,
                        alignItems: "center",
                        flexWrap: "wrap",
                        marginTop: SPACE.sm,
                    }}
                >
                    <div style={{ flex: 1, minWidth: "180px" }}>{ui.failureText(view.listError)}</div>
                    <div style={{ flex: "0 0 auto" }}>
                        <DialogButton onClick={onRefresh}>{ui.retry}</DialogButton>
                    </div>
                </div>
            ) : null}

            {total > 0 && list.shown > 0 ? (
                <div style={{ marginTop: SPACE.md }}>
                    {list.groups.map((group) => (
                        <div key={group.key}>
                            <div
                                className="scn-ach-group scn-reveal"
                                role="heading"
                                aria-level={3}
                                style={revealStyle(0)}
                            >
                                {groupLabel(group, ui)}
                            </div>
                            {group.items.map((achievement, index) => (
                                <AchievementRow
                                    key={achievement.apiname}
                                    achievement={achievement}
                                    index={index}
                                    showHidden={showHidden}
                                    progressKnown={progressKnown}
                                    ui={ui}
                                />
                            ))}
                        </div>
                    ))}
                </div>
            ) : null}

            {total > 0 && list.shown === 0 ? (
                <div
                    style={{
                        ...panelStyle,
                        display: "flex",
                        gap: SPACE.sm,
                        alignItems: "center",
                        flexWrap: "wrap",
                        marginTop: SPACE.md,
                    }}
                >
                    <span style={{ flex: 1, minWidth: "180px" }}>{ui.achievementsNoMatch}</span>
                    <div style={{ flex: "0 0 auto" }}>
                        <DialogButton className="scn-button" onClick={resetFilters}>
                            {ui.achievementsResetFilters}
                        </DialogButton>
                    </div>
                </div>
            ) : null}

            {total === 0 && !loading && !view.listError ? (
                <div style={{ ...panelStyle, display: "flex", gap: SPACE.sm, alignItems: "center", flexWrap: "wrap" }}>
                    <span style={{ flex: 1, minWidth: "180px", color: MUTED }}>{ui.noAchievements}</span>
                    <div style={{ flex: "0 0 auto" }}>
                        <DialogButton onClick={onRefresh}>{ui.refresh}</DialogButton>
                    </div>
                </div>
            ) : null}

            {total === 0 && loading ? (
                <div style={{ ...panelStyle, display: "flex", alignItems: "center", gap: SPACE.sm }}>
                    <Spinner style={{ width: 16, height: 16 }} /> {ui.loadingAchievements}
                </div>
            ) : null}
        </div>
    );
}
