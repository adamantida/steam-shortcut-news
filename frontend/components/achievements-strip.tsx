import type { AchievementView } from "../core/resolve";
import { ACCENT, DIVIDER, HEADING, MUTED } from "../core/theme";

const ICON_LIMIT = 14;

/** Compact achievements panel shown under the news on a game page. */
export function AchievementsStrip({ view }: { view: AchievementView }): JSX.Element {
    const total = view.achievements.length;
    const unlocked = view.achievements.filter((item) => item.unlocked).length;
    const percent = total > 0 ? Math.round((unlocked / total) * 100) : 0;
    const summary = view.hasApiKey
        ? `${unlocked} of ${total} unlocked${view.owned ? "" : " · game not in your library"}`
        : "add a Steam Web API key to see these";

    return (
        <div style={{ marginTop: "14px", paddingTop: "14px", borderTop: DIVIDER }}>
            <div style={{ display: "flex", alignItems: "baseline", gap: "10px", marginBottom: "8px" }}>
                <span style={{ color: HEADING, fontSize: "16px", fontWeight: 600 }}>Achievements</span>
                <span style={{ color: MUTED, fontSize: "12px" }}>{summary}</span>
            </div>

            {view.hasApiKey && total > 0 && (
                <>
                    <div
                        style={{
                            height: "4px",
                            borderRadius: "2px",
                            background: "rgba(255,255,255,0.12)",
                            marginBottom: "10px",
                            overflow: "hidden",
                        }}
                    >
                        <div style={{ width: `${percent}%`, height: "100%", background: ACCENT }} />
                    </div>
                    <div style={{ display: "flex", flexWrap: "wrap", gap: "6px" }}>
                        {view.achievements.slice(0, ICON_LIMIT).map((achievement) => {
                            const source = achievement.unlocked ? achievement.icon : achievement.icongray;
                            if (!source) {
                                return null;
                            }
                            const rarity =
                                achievement.globalPercent !== undefined
                                    ? ` · ${achievement.globalPercent.toFixed(1)}%`
                                    : "";
                            return (
                                <img
                                    key={achievement.apiname}
                                    src={source}
                                    alt=""
                                    title={`${achievement.displayName}${rarity}`}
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
                </>
            )}
        </div>
    );
}
