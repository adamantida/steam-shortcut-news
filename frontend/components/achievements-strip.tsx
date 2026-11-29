import { DialogButton } from "@steambrew/client";
import { API_KEY_URL, openExternal } from "../core/navigation";
import type { AchievementView } from "../core/resolve";
import {
    HEADING,
    MUTED,
    badgeStyle,
    localBadgeStyle,
    progressFillStyle,
    progressPercent,
    progressTrackStyle,
} from "../core/theme";
import { useUiStrings } from "../core/use-language";

const ICON_LIMIT = 14;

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
        <div style={{ marginTop: "14px", paddingTop: "14px", borderTop: "1px solid rgba(255,255,255,0.07)" }}>
            <div style={{ display: "flex", alignItems: "center", gap: "10px", marginBottom: "8px", flexWrap: "wrap" }}>
                <span style={{ color: HEADING, fontSize: "16px", fontWeight: 600 }}>{ui.achievements}</span>
                <span style={{ color: MUTED, fontSize: "12px", flex: 1, minWidth: "160px" }}>{summary}</span>
                {source === "emulator" && localStore ? (
                    <span style={localBadgeStyle}>{ui.emulatorBadgeText(localStore.source)}</span>
                ) : null}
                {listOnly ? (
                    <span style={badgeStyle} title={ui.listOnly}>
                        {ui.listOnlyBadge}
                    </span>
                ) : null}
            </div>

            {!loading && view && !hasApiKey ? (
                <div style={{ display: "flex", alignItems: "center", gap: "10px", flexWrap: "wrap" }}>
                    <span style={{ color: MUTED, fontSize: "12px", flex: 1, minWidth: "180px" }}>{ui.noKeyLong}</span>
                    <DialogButton onClick={() => openExternal(API_KEY_URL)}>{ui.openKeyPage}</DialogButton>
                </div>
            ) : null}

            {!loading && view && hasApiKey && total > 0 && source !== null ? (
                <div style={{ ...progressTrackStyle, marginBottom: "10px" }}>
                    <div style={{ ...progressFillStyle, width: progressPercent(unlocked, total) + "%" }} />
                </div>
            ) : null}

            {!loading && listOnly ? (
                <div style={{ color: MUTED, fontSize: "12px", marginBottom: "8px" }}>
                    {view && view.progressError ? ui.failureText(view.progressError) : ui.progressUnavailable}
                </div>
            ) : null}

            {!loading && view && hasApiKey && total === 0 ? (
                <div style={{ color: MUTED, fontSize: "12px", display: "flex", alignItems: "center", gap: "10px", flexWrap: "wrap" }}>
                    <span style={{ flex: 1, minWidth: "160px" }}>
                        {view.listError ? ui.failureText(view.listError) : ui.noAchievements}
                    </span>
                    {view.listError && onRefresh ? <DialogButton onClick={onRefresh}>{ui.retry}</DialogButton> : null}
                </div>
            ) : null}

            {!loading && !view && onRefresh ? <DialogButton onClick={onRefresh}>{ui.retry}</DialogButton> : null}

            {!loading && view && hasApiKey && total > 0 && source === "emulator" && localStore ? (
                <div style={{ color: MUTED, fontSize: "12px", marginBottom: "8px" }}>
                    {ui.progressReadFromEmulator(localStore.source)}
                </div>
            ) : null}

            {!loading && view && hasApiKey && total > 0 && source !== null && ownedNote ? (
                <div style={{ color: MUTED, fontSize: "12px", marginBottom: "8px" }}>{ownedNote}</div>
            ) : null}

            {!loading && view && hasApiKey && total > 0 ? (
                <div style={{ display: "flex", flexWrap: "wrap", gap: "6px" }}>
                    {view.achievements.slice(0, ICON_LIMIT).map((achievement) => {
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
                        const title = concealed ? ui.hiddenAchievement : achievement.displayName + rarity;
                        return (
                            <img
                                key={achievement.apiname}
                                src={icon}
                                alt=""
                                title={title}
                                style={{
                                    width: "40px",
                                    height: "40px",
                                    borderRadius: "4px",
                                    background: "rgba(0,0,0,0.3)",
                                    opacity: source === null ? 0.7 : 1,
                                }}
                            />
                        );
                    })}
                </div>
            ) : null}
        </div>
    );
}
