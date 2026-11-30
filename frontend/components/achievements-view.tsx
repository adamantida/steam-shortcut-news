import { DialogButton, Spinner } from "@steambrew/client";
import type { CSSProperties } from "react";
import { API_KEY_URL, openExternal } from "../core/navigation";
import type { AchievementView } from "../core/resolve";
import type { Achievement, EmulatorProgress } from "../core/steam";
import type { UiStrings } from "../core/strings";
import {
    ACCENT,
    BORDER_SOFT,
    HEADING,
    MUTED,
    RADIUS_CARD,
    RADIUS_CHIP,
    RADIUS_ICON,
    SPACE,
    SURFACE_GLASS,
    TEXT,
    TRACK_BACKGROUND,
    TYPE,
    errorStyle,
    noteStyle,
    panelStyle,
    PROGRESS_GRADIENT,
    progressPercent,
} from "../core/theme";
import { useUiStrings } from "../core/use-language";

const toolbarStyle: CSSProperties = {
    display: "flex",
    alignItems: "flex-start",
    gap: SPACE.sm,
    flexWrap: "wrap",
};

const gridStyle: CSSProperties = {
    display: "grid",
    gridTemplateColumns: "repeat(auto-fill, minmax(260px, 1fr))",
    gap: SPACE.sm,
    marginTop: SPACE.sm,
};

const achievementCardStyle: CSSProperties = {
    display: "flex",
    alignItems: "flex-start",
    gap: 10,
    padding: 10,
    background: SURFACE_GLASS,
    border: BORDER_SOFT,
    borderRadius: RADIUS_CARD,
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

const nameStyle: CSSProperties = {
    color: HEADING,
    fontSize: TYPE.bodyLarge,
    fontWeight: 600,
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
};

const descriptionStyle: CSSProperties = {
    marginTop: 2,
    fontSize: TYPE.body,
    lineHeight: 1.4,
};

const concealedStyle: CSSProperties = {
    ...descriptionStyle,
    fontStyle: "italic",
};

const metaStyle: CSSProperties = {
    display: "flex",
    alignItems: "baseline",
    gap: SPACE.sm,
    marginTop: 6,
    fontSize: TYPE.meta,
};

/** The shared 6px progress track: chip radius, accent glow, blue-to-purple fill. */
function ProgressTrack(props: { unlocked: number; total: number }): JSX.Element {
    return (
        <div
            style={{
                height: 6,
                marginTop: SPACE.xs,
                borderRadius: RADIUS_CHIP,
                background: TRACK_BACKGROUND,
                overflow: "hidden",
            }}
        >
            <div
                style={{
                    height: "100%",
                    width: progressPercent(props.unlocked, props.total) + "%",
                    borderRadius: RADIUS_CHIP,
                    background: PROGRESS_GRADIENT,
                    boxShadow: "0 0 12px rgba(102,192,244,0.35)",
                }}
            />
        </div>
    );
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

function AchievementCard(props: {
    achievement: Achievement;
    showHidden: boolean;
    progressKnown: boolean;
    ui: UiStrings;
}): JSX.Element {
    const { achievement, showHidden, progressKnown, ui } = props;
    // Hidden entries only stay concealed while locked; an unlocked one reveals its real text.
    const concealed = achievement.hidden && !achievement.unlocked && !showHidden;
    // #22: gray icons only when a progress source actually says the entry is locked.
    const icon = progressKnown
        ? achievement.unlocked
            ? achievement.icon
            : achievement.icongray
        : achievement.icon || achievement.icongray;
    const unlockDate =
        achievement.unlocked && achievement.unlockTime !== undefined ? ui.date(achievement.unlockTime) : "";
    const percent = achievement.globalPercent;
    const cellClass = progressKnown
        ? achievement.unlocked
            ? "scn-icon-cell scn-icon-cell--unlocked"
            : "scn-icon-cell scn-icon-cell--locked"
        : "scn-icon-cell";

    return (
        <div className="scn-card" style={achievementCardStyle}>
            {icon ? (
                <img src={icon} alt="" className={cellClass} style={progressKnown ? iconStyle : neutralIconStyle} />
            ) : (
                <div className={cellClass} style={progressKnown ? iconStyle : neutralIconStyle} />
            )}
            <div style={{ flex: 1, minWidth: 0 }}>
                <div style={nameStyle}>{concealed ? ui.hiddenAchievement : achievement.displayName}</div>
                <div style={concealed ? concealedStyle : descriptionStyle}>
                    {concealed ? ui.hiddenAchievement : achievement.description}
                </div>
                {percent !== undefined || unlockDate || !progressKnown ? (
                    <div style={metaStyle}>
                        {percent !== undefined ? <span>{ui.ofPlayers(percent)}</span> : null}
                        {!progressKnown ? (
                            <span className="scn-chip scn-chip--accent" title={ui.progressUnavailable}>
                                {ui.listOnlyBadge}
                            </span>
                        ) : null}
                        {unlockDate ? (
                            <span style={{ marginLeft: "auto", color: ACCENT }}>{ui.unlockedOn(unlockDate)}</span>
                        ) : null}
                    </div>
                ) : null}
            </div>
        </div>
    );
}

/**
 * Full achievements panel for the plugin page. A progress bar appears only when
 * progressSource is non-null; ownership is explained in all three states.
 */
export function AchievementsView(props: {
    view: AchievementView | null;
    loading: boolean;
    showHidden: boolean;
    onRefresh: () => void;
}): JSX.Element {
    const { view, loading, showHidden, onRefresh } = props;
    const ui = useUiStrings();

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
                        <DialogButton onClick={onRefresh}>{ui.refresh}</DialogButton>
                    </div>
                )}
            </div>
        );
    }

    if (!view.hasApiKey) {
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

    const total = view.achievements.length;
    const unlocked = view.achievements.filter((achievement) => achievement.unlocked).length;
    const source = view.progressSource;
    // #23: source-aware ownership text; emulator progress says "no Steam progress".
    const ownedNote = ui.ownedText(view.owned, source);
    const localStore = view.localStore;
    const otherStores = otherEmulatorStores(localStore, ui);
    const summary =
        total > 0
            ? ui.progressSummary(source, unlocked, total)
            : loading
              ? ui.loadingAchievements
              : view.listError
                ? ui.achievementsListFailed
                : ui.noAchievements;

    return (
        <div style={{ color: TEXT, fontSize: TYPE.bodyLarge, lineHeight: 1.5 }}>
            <div style={toolbarStyle}>
                <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontSize: TYPE.bodyLarge }}>{summary}</div>
                    {total > 0 && source !== null ? <ProgressTrack unlocked={unlocked} total={total} /> : null}
                </div>
                <div style={{ display: "flex", gap: SPACE.sm, alignItems: "center", flexWrap: "wrap" }}>
                    {source === "emulator" && localStore ? (
                        <span className="scn-chip scn-chip--gold">{ui.emulatorBadgeText(localStore.source)}</span>
                    ) : null}
                    {source === null && total > 0 ? (
                        <span className="scn-chip scn-chip--accent" title={ui.listOnly}>
                            {ui.listOnlyBadge}
                        </span>
                    ) : null}
                    <DialogButton onClick={onRefresh} disabled={loading}>
                        {loading ? ui.loading : ui.refresh}
                    </DialogButton>
                </div>
            </div>

            {ownedNote && total > 0 ? <div style={noteStyle}>{ownedNote}</div> : null}

            {source === "emulator" && localStore ? (
                <div style={noteStyle}>
                    {ui.progressFromEmulator(localStore.source)}
                    {otherStores.length > 0 ? " " + ui.otherStores(otherStores) : ""}
                </div>
            ) : null}

            {source === null && total > 0 ? (
                <div style={noteStyle}>
                    {view.progressError ? ui.failureText(view.progressError) : ui.progressUnavailable}
                </div>
            ) : null}

            {view.listError ? (
                <div style={{ ...errorStyle, display: "flex", gap: SPACE.sm, alignItems: "center", flexWrap: "wrap" }}>
                    <div style={{ flex: 1, minWidth: "180px" }}>{ui.failureText(view.listError)}</div>
                    <DialogButton onClick={onRefresh}>{ui.retry}</DialogButton>
                </div>
            ) : null}

            {total > 0 ? (
                <div style={gridStyle}>
                    {view.achievements.map((achievement) => (
                        <AchievementCard
                            key={achievement.apiname}
                            achievement={achievement}
                            showHidden={showHidden}
                            progressKnown={source !== null}
                            ui={ui}
                        />
                    ))}
                </div>
            ) : null}

            {total === 0 && !loading && !view.listError ? (
                <div style={panelStyle}>
                    <span style={{ color: MUTED }}>{ui.noAchievements}</span>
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
