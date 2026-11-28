import type { CSSProperties } from "react";
import type { Achievement } from "../core/steam";

export type AchievementsState = {
    loading: boolean;
    error: string | null;
    hasApiKey: boolean;
    owned: boolean;
    achievements: Achievement[];
};

const API_KEY_URL = "https://steamcommunity.com/dev/apikey";

const TEXT = "#b8b6b4";
const HEADING = "#ffffff";
const ACCENT = "#66c0f4";
const CARD_BACKGROUND = "rgba(0,0,0,0.2)";
const CARD_BORDER = "1px solid rgba(255,255,255,0.1)";

const toolbarStyle: CSSProperties = {
    display: "flex",
    alignItems: "flex-start",
    gap: 8,
};

const summaryStyle: CSSProperties = {
    fontSize: 13,
};

const progressTrackStyle: CSSProperties = {
    height: 4,
    marginTop: 6,
    borderRadius: 2,
    overflow: "hidden",
    background: "rgba(255,255,255,0.12)",
};

const progressFillStyle: CSSProperties = {
    height: "100%",
    borderRadius: 2,
    background: ACCENT,
};

const buttonStyle: CSSProperties = {
    flex: "0 0 auto",
    padding: "4px 10px",
    fontSize: 12,
    color: ACCENT,
    background: "rgba(102,192,244,0.15)",
    border: "1px solid rgba(102,192,244,0.4)",
    borderRadius: 3,
    cursor: "pointer",
};

const panelStyle: CSSProperties = {
    marginTop: 8,
    padding: 10,
    fontSize: 12,
    background: CARD_BACKGROUND,
    border: CARD_BORDER,
    borderRadius: 8,
};

const noteStyle: CSSProperties = {
    marginTop: 8,
    padding: "6px 10px",
    fontSize: 12,
    background: CARD_BACKGROUND,
    border: CARD_BORDER,
    borderLeft: `3px solid ${ACCENT}`,
    borderRadius: 8,
};

const gridStyle: CSSProperties = {
    display: "grid",
    gridTemplateColumns: "repeat(auto-fill, minmax(260px, 1fr))",
    gap: 8,
    marginTop: 8,
};

const cardStyle: CSSProperties = {
    display: "flex",
    alignItems: "flex-start",
    gap: 10,
    padding: 10,
    background: CARD_BACKGROUND,
    border: CARD_BORDER,
    borderRadius: 8,
};

const iconStyle: CSSProperties = {
    flex: "0 0 auto",
    width: 48,
    height: 48,
    borderRadius: 4,
    background: "rgba(0,0,0,0.25)",
    objectFit: "contain",
};

const nameStyle: CSSProperties = {
    color: HEADING,
    fontSize: 13,
    fontWeight: 600,
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
};

const descriptionStyle: CSSProperties = {
    marginTop: 2,
    fontSize: 12,
    lineHeight: 1.4,
};

const concealedStyle: CSSProperties = {
    ...descriptionStyle,
    fontStyle: "italic",
};

const metaStyle: CSSProperties = {
    display: "flex",
    alignItems: "baseline",
    gap: 8,
    marginTop: 6,
    fontSize: 11,
};

function formatPercent(percent: number): string {
    return `${Math.round(percent * 10) / 10}`;
}

function formatUnlockTime(unixSeconds: number): string {
    const date = new Date(unixSeconds * 1000);
    return Number.isNaN(date.getTime()) ? "" : date.toLocaleDateString();
}

function AchievementCard(props: { achievement: Achievement; showHidden: boolean }): JSX.Element {
    const { achievement, showHidden } = props;
    // Hidden entries only stay concealed while locked; an unlocked one reveals its real text.
    const concealed = achievement.hidden && !achievement.unlocked && !showHidden;
    const icon = achievement.unlocked ? achievement.icon : achievement.icongray;
    const unlockDate =
        achievement.unlocked && achievement.unlockTime !== undefined ? formatUnlockTime(achievement.unlockTime) : "";
    const percent = achievement.globalPercent;

    return (
        <div style={cardStyle}>
            {icon ? <img src={icon} alt="" style={iconStyle} /> : <div style={iconStyle} />}
            <div style={{ flex: 1, minWidth: 0 }}>
                <div style={nameStyle}>{achievement.displayName}</div>
                <div style={concealed ? concealedStyle : descriptionStyle}>
                    {concealed ? "Hidden achievement" : achievement.description}
                </div>
                {percent !== undefined || unlockDate ? (
                    <div style={metaStyle}>
                        {percent !== undefined ? <span>{formatPercent(percent)}% of players</span> : null}
                        {unlockDate ? (
                            <span style={{ marginLeft: "auto", color: ACCENT }}>Unlocked {unlockDate}</span>
                        ) : null}
                    </div>
                ) : null}
            </div>
        </div>
    );
}

export function AchievementsView(props: {
    state: AchievementsState;
    showHidden: boolean;
    onRefresh: () => void;
}): JSX.Element {
    const { state, showHidden, onRefresh } = props;
    const total = state.achievements.length;
    const unlocked = state.achievements.filter((achievement) => achievement.unlocked).length;
    const unlockedWidth = total > 0 ? (unlocked / total) * 100 : 0;

    let content: JSX.Element | null = null;
    if (!state.hasApiKey) {
        content = (
            <div style={panelStyle}>
                <div style={{ color: HEADING, marginBottom: 4 }}>Achievements need a Steam API key</div>
                <div>
                    News works without one. Create a key at{" "}
                    <a href={API_KEY_URL} target="_blank" rel="noreferrer" style={{ color: ACCENT }}>
                        steamcommunity.com/dev/apikey
                    </a>{" "}
                    and paste it into the plugin settings.
                </div>
            </div>
        );
    } else if (total > 0) {
        content = (
            <div style={gridStyle}>
                {state.achievements.map((achievement) => (
                    <AchievementCard key={achievement.apiname} achievement={achievement} showHidden={showHidden} />
                ))}
            </div>
        );
    } else if (!state.error) {
        content = (
            <div style={panelStyle}>
                {state.loading ? "Loading achievements…" : "Steam has no achievements for this game"}
            </div>
        );
    }

    // A failed refresh keeps the last known list visible, with the error sitting above it.
    const errorBanner =
        state.hasApiKey && state.error ? (
            <div style={{ ...panelStyle, display: "flex", alignItems: "center", gap: 8 }}>
                <div style={{ flex: 1 }}>{state.error}</div>
                <button type="button" style={buttonStyle} onClick={onRefresh}>
                    Retry
                </button>
            </div>
        ) : null;

    return (
        <div style={{ color: TEXT, fontSize: 13, lineHeight: 1.5 }}>
            <div style={toolbarStyle}>
                {total > 0 ? (
                    <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={summaryStyle}>
                            <span style={{ color: ACCENT, fontWeight: 600 }}>{unlocked}</span>
                            {` of ${total} unlocked`}
                        </div>
                        <div style={progressTrackStyle}>
                            <div style={{ ...progressFillStyle, width: `${unlockedWidth}%` }} />
                        </div>
                    </div>
                ) : (
                    <div style={{ flex: 1 }} />
                )}
                <button
                    type="button"
                    style={state.loading ? { ...buttonStyle, opacity: 0.6 } : buttonStyle}
                    onClick={onRefresh}
                    disabled={state.loading}
                >
                    Refresh
                </button>
            </div>

            {state.hasApiKey && state.owned === false ? (
                <div style={noteStyle}>
                    This is the achievement list Steam has for this game. It is not in your Steam library, so no
                    progress is tracked for this account.
                </div>
            ) : null}

            {errorBanner}
            {content}
        </div>
    );
}
