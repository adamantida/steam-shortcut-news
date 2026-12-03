import { DialogButton } from "@steambrew/client";
import type { CSSProperties } from "react";
import { API_KEY_URL, openExternal } from "../core/navigation";
import type { AchievementView } from "../core/resolve";
import {
    BORDER_SOFT,
    HEADING,
    MUTED,
    PROGRESS_GRADIENT,
    RADIUS_CHIP,
    RADIUS_ICON,
    SPACE,
    TRACK_BACKGROUND,
    TYPE,
    progressPercent,
} from "../core/theme";
import { useUiStrings } from "../core/use-language";

const ICON_LIMIT = 14;
const ICON_SIZE = 40;

/**
 * Compact achievements panel shown under the news on a shortcut page.
 * The bar only exists when there is a real progress source; a list-only view
 * never invents a "0 of N" and never paints entries as locked (#22).
 */
export function AchievementsStrip(props: {
    view: AchievementView | null;
    loading: boolean;
    showHidden: boolean;
    onRefresh?: () => void;
}): JSX.Element {
    const { view, loading, showHidden, onRefresh } = props;
    const ui = useUiStrings();
    const total = view ? view.achievements.length : 0;
    const unlocked = view ? view.achievements.filter((achievement) => achievement.unlocked).length : 0;
    const source = view ? view.progressSource : null;
    const hasApiKey = view ? view.hasApiKey : true;
    // #23: ownership text is source-aware, so it never contradicts a local bar.
    const ownedNote = view ? ui.ownedText(view.owned, source) : null;
    const localStore = view ? view.localStore : null;
    const listOnly = view !== null && hasApiKey && total > 0 && source === null;

    let summary: string;
    if (loading) {
        summary = ui.loadingAchievements;
    } else if (!view) {
        summary = ui.achievementsUnavailable;
    } else if (!hasApiKey) {
        summary = ui.noKeyShort;
    } else if (total > 0) {
        summary = ui.progressSummary(source, unlocked, total);
    } else if (view.listError) {
        summary = ui.achievementsListFailed;
    } else {
        summary = ui.noAchievements;
    }

    return (
        <div style={{ marginTop: SPACE.md, paddingTop: SPACE.md, borderTop: BORDER_SOFT }}>
            <div
                style={{
                    display: "flex",
                    alignItems: "center",
                    gap: SPACE.sm,
                    marginBottom: SPACE.sm,
                    flexWrap: "wrap",
                }}
            >
                <span style={{ color: HEADING, fontSize: TYPE.title, fontWeight: 600 }}>{ui.achievements}</span>
                <span style={{ color: MUTED, fontSize: TYPE.body, flex: 1, minWidth: "160px" }}>{summary}</span>
                {source === "emulator" && localStore ? (
                    <span className="scn-chip scn-chip--gold">{ui.emulatorBadgeText(localStore.source)}</span>
                ) : null}
                {listOnly ? (
                    <span className="scn-chip scn-chip--accent" title={ui.listOnly}>
                        {ui.listOnlyBadge}
                    </span>
                ) : null}
            </div>

            {!loading && view && !hasApiKey ? (
                <div style={{ display: "flex", alignItems: "center", gap: SPACE.sm, flexWrap: "wrap" }}>
                    <span style={{ color: MUTED, fontSize: TYPE.body, flex: 1, minWidth: "180px" }}>{ui.noKeyLong}</span>
                    <DialogButton onClick={() => openExternal(API_KEY_URL)}>{ui.openKeyPage}</DialogButton>
                </div>
            ) : null}

            {!loading && view && hasApiKey && total > 0 && source !== null ? (
                <div
                    style={{
                        height: 6,
                        marginBottom: SPACE.sm,
                        borderRadius: RADIUS_CHIP,
                        background: TRACK_BACKGROUND,
                        overflow: "hidden",
                    }}
                >
                    <div
                        style={{
                            height: "100%",
                            width: progressPercent(unlocked, total) + "%",
                            borderRadius: RADIUS_CHIP,
                            background: PROGRESS_GRADIENT,
                            boxShadow: "0 0 12px rgba(228,167,74,0.35)",
                        }}
                    />
                </div>
            ) : null}

            {!loading && listOnly ? (
                <div style={{ color: MUTED, fontSize: TYPE.body, marginBottom: SPACE.sm }}>
                    {view && view.progressError ? ui.failureText(view.progressError) : ui.progressUnavailable}
                </div>
            ) : null}

            {!loading && view && hasApiKey && total === 0 ? (
                <div
                    style={{
                        color: MUTED,
                        fontSize: TYPE.body,
                        display: "flex",
                        alignItems: "center",
                        gap: SPACE.sm,
                        flexWrap: "wrap",
                    }}
                >
                    <span style={{ flex: 1, minWidth: "160px" }}>
                        {view.listError ? ui.failureText(view.listError) : ui.noAchievements}
                    </span>
                    {view.listError && onRefresh ? <DialogButton onClick={onRefresh}>{ui.retry}</DialogButton> : null}
                </div>
            ) : null}

            {!loading && !view && onRefresh ? <DialogButton onClick={onRefresh}>{ui.retry}</DialogButton> : null}

            {!loading && view && hasApiKey && total > 0 && source === "emulator" && localStore ? (
                <div style={{ color: MUTED, fontSize: TYPE.body, marginBottom: SPACE.sm }}>
                    {ui.progressReadFromEmulator(localStore.source)}
                </div>
            ) : null}

            {!loading && view && hasApiKey && total > 0 && source !== null && ownedNote ? (
                <div style={{ color: MUTED, fontSize: TYPE.body, marginBottom: SPACE.sm }}>{ownedNote}</div>
            ) : null}

            {!loading && view && hasApiKey && total > 0 ? (
                <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                    {view.achievements.slice(0, ICON_LIMIT).map((achievement, index) => {
                        // #22: list-only entries keep their normal icon, muted, never the gray one.
                        const icon =
                            source === null
                                ? achievement.icon || achievement.icongray
                                : achievement.unlocked
                                  ? achievement.icon
                                  : achievement.icongray;
                        if (!icon) {
                            return null;
                        }
                        const concealed = achievement.hidden && !achievement.unlocked && !showHidden;
                        const rarity =
                            achievement.globalPercent !== undefined
                                ? " · " + ui.ofPlayers(achievement.globalPercent)
                                : "";
                        // Only a proven unlock has a date; list-only entries stay dateless.
                        const unlockDate =
                            achievement.unlocked === true && achievement.unlockTime
                                ? " · " + ui.unlockedOn(ui.dateTime(achievement.unlockTime))
                                : "";
                        const title = concealed ? ui.hiddenAchievement : achievement.displayName + rarity + unlockDate;
                        const cellClass =
                            source === null
                                ? "scn-icon-cell"
                                : achievement.unlocked
                                  ? "scn-icon-cell scn-icon-cell--unlocked"
                                  : "scn-icon-cell scn-icon-cell--locked";
                        // The reveal animation owns opacity and transform, so it runs
                        // on a wrapper: on the icon itself it would override the
                        // locked dimming and the unlocked hover lift.
                        return (
                            <span
                                key={achievement.apiname}
                                className="scn-reveal"
                                style={
                                    {
                                        display: "inline-flex",
                                        "--scn-index": Math.min(index, 10),
                                    } as CSSProperties
                                }
                            >
                                <img
                                    src={icon}
                                    alt=""
                                    title={title}
                                    className={cellClass}
                                    style={{
                                        width: ICON_SIZE,
                                        height: ICON_SIZE,
                                        boxSizing: "border-box",
                                        borderRadius: RADIUS_ICON,
                                        border: BORDER_SOFT,
                                        background: "rgba(0,0,0,0.30)",
                                        opacity: source === null ? 0.7 : undefined,
                                    }}
                                />
                            </span>
                        );
                    })}
                </div>
            ) : null}
        </div>
    );
}
