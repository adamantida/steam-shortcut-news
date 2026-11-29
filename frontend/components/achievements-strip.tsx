import { DialogButton } from "@steambrew/client";
import { formatPercent } from "../core/format";
import { API_KEY_URL, openExternal } from "../core/navigation";
import type { AchievementView } from "../core/resolve";
import {
    emulatorBadgeText,
    failureText,
    ownedText,
    progressSummary,
    sourceLabel,
    STRINGS,
} from "../core/strings";
import {
    HEADING,
    MUTED,
    badgeStyle,
    localBadgeStyle,
    progressFillStyle,
    progressPercent,
    progressTrackStyle,
} from "../core/theme";

const ICON_LIMIT = 14;

/**
 * Compact achievements panel shown under the news on a shortcut page.
 * The bar only exists when there is a real progress source; a list-only view
 * never invents a "0 of N".
 */
export function AchievementsStrip(props: {
    view: AchievementView | null;
    loading: boolean;
    showHidden: boolean;
    onRefresh?: () => void;
}): JSX.Element {
    const { view, loading, showHidden, onRefresh } = props;
    const total = view ? view.achievements.length : 0;
    const unlocked = view ? view.achievements.filter((achievement) => achievement.unlocked).length : 0;
    const source = view ? view.progressSource : null;
    const hasApiKey = view ? view.hasApiKey : true;
    const ownedNote = view ? ownedText(view.owned) : null;
    const localStore = view ? view.localStore : null;

    let summary: string;
    if (loading) {
        summary = "Loading achievements…";
    } else if (!view) {
        summary = "Achievements could not be loaded.";
    } else if (!hasApiKey) {
        summary = STRINGS.noKeyShort;
    } else if (total > 0) {
        summary = progressSummary(source, unlocked, total);
    } else if (view.listError) {
        summary = "The achievement list could not be loaded.";
    } else {
        summary = STRINGS.noAchievements;
    }

    return (
        <div style={{ marginTop: "14px", paddingTop: "14px", borderTop: "1px solid rgba(255,255,255,0.07)" }}>
            <div style={{ display: "flex", alignItems: "center", gap: "10px", marginBottom: "8px", flexWrap: "wrap" }}>
                <span style={{ color: HEADING, fontSize: "16px", fontWeight: 600 }}>{STRINGS.achievements}</span>
                <span style={{ color: MUTED, fontSize: "12px", flex: 1, minWidth: "160px" }}>{summary}</span>
                {source === "emulator" && localStore ? (
                    <span style={localBadgeStyle}>{emulatorBadgeText(localStore.source)}</span>
                ) : null}
                {source === null && view && hasApiKey && total > 0 ? <span style={badgeStyle}>List only</span> : null}
            </div>

            {!loading && view && !hasApiKey ? (
                <div style={{ display: "flex", alignItems: "center", gap: "10px", flexWrap: "wrap" }}>
                    <span style={{ color: MUTED, fontSize: "12px", flex: 1, minWidth: "180px" }}>{STRINGS.noKeyLong}</span>
                    <DialogButton onClick={() => openExternal(API_KEY_URL)}>{STRINGS.openKeyPage}</DialogButton>
                </div>
            ) : null}

            {!loading && view && hasApiKey && total > 0 && source !== null ? (
                <div style={{ ...progressTrackStyle, marginBottom: "10px" }}>
                    <div style={{ ...progressFillStyle, width: progressPercent(unlocked, total) + "%" }} />
                </div>
            ) : null}

            {!loading && view && hasApiKey && total > 0 && source === null ? (
                <div style={{ color: MUTED, fontSize: "12px", marginBottom: "8px" }}>
                    {view.progressError
                        ? failureText(view.progressError)
                        : ownedNote ?? "Steam did not return personal progress for this game."}
                </div>
            ) : null}

            {!loading && view && hasApiKey && total === 0 ? (
                <div style={{ color: MUTED, fontSize: "12px", display: "flex", alignItems: "center", gap: "10px", flexWrap: "wrap" }}>
                    <span style={{ flex: 1, minWidth: "160px" }}>
                        {view.listError ? failureText(view.listError) : STRINGS.noAchievements}
                    </span>
                    {view.listError && onRefresh ? <DialogButton onClick={onRefresh}>{STRINGS.retry}</DialogButton> : null}
                </div>
            ) : null}

            {!loading && !view && onRefresh ? <DialogButton onClick={onRefresh}>{STRINGS.retry}</DialogButton> : null}

            {!loading && view && hasApiKey && total > 0 && source === "emulator" && localStore ? (
                <div style={{ color: MUTED, fontSize: "12px", marginBottom: "8px" }}>
                    {"Progress was read from " + sourceLabel(localStore.source) + " and is read-only. It is not Steam progress."}
                </div>
            ) : null}

            {!loading && view && hasApiKey && total > 0 && source !== null && ownedNote ? (
                <div style={{ color: MUTED, fontSize: "12px", marginBottom: "8px" }}>{ownedNote}</div>
            ) : null}

            {!loading && view && hasApiKey && total > 0 ? (
                <div style={{ display: "flex", flexWrap: "wrap", gap: "6px" }}>
                    {view.achievements.slice(0, ICON_LIMIT).map((achievement) => {
                        const icon = achievement.unlocked ? achievement.icon : achievement.icongray;
                        if (!icon) {
                            return null;
                        }
                        const concealed = achievement.hidden && !achievement.unlocked && !showHidden;
                        const rarity =
                            achievement.globalPercent !== undefined
                                ? " · " + formatPercent(achievement.globalPercent) + " of players"
                                : "";
                        const title = concealed ? STRINGS.hiddenAchievement : achievement.displayName + rarity;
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
                                }}
                            />
                        );
                    })}
                </div>
            ) : null}
        </div>
    );
}
