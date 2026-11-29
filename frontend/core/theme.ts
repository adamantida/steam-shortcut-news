import type { CSSProperties } from "react";

/** Colours and shapes taken from the Steam desktop client, so the plugin sits in naturally. */
export const TEXT = "#b8b6b4";
export const HEADING = "#ffffff";
export const MUTED = "#8f98a0";
export const FAINT = "#6b6b6b";
export const ACCENT = "#66c0f4";
export const WARNING = "#e5a00d";
export const DANGER = "#ff6b6b";
export const SUCCESS = "#a4d007";
export const CARD_BACKGROUND = "rgba(0,0,0,0.2)";
export const CARD_BACKGROUND_STRONG = "rgba(23,26,33,0.96)";
export const CARD_BORDER = "1px solid rgba(255,255,255,0.1)";
export const DIVIDER = "1px solid rgba(255,255,255,0.07)";
export const ACCENT_BACKGROUND = "rgba(102,192,244,0.15)";
export const ACCENT_BORDER = "1px solid rgba(102,192,244,0.4)";
export const TRACK_BACKGROUND = "rgba(255,255,255,0.12)";
export const RADIUS = "8px";
export const RADIUS_SMALL = "4px";
export const FONT_SIZE = 13;

/** The main bordered surface used by the page, cards and notices. */
export const cardStyle: CSSProperties = {
    background: CARD_BACKGROUND,
    border: CARD_BORDER,
    borderRadius: RADIUS,
    padding: "16px 18px",
    color: TEXT,
    fontSize: 14,
};

/** A smaller inset surface for one piece of information. */
export const panelStyle: CSSProperties = {
    background: CARD_BACKGROUND,
    border: CARD_BORDER,
    borderRadius: RADIUS,
    padding: "12px 14px",
    color: TEXT,
    fontSize: FONT_SIZE,
    lineHeight: 1.5,
};

export const noteStyle: CSSProperties = {
    ...panelStyle,
    borderLeft: "3px solid " + ACCENT,
};

export const warningStyle: CSSProperties = {
    ...panelStyle,
    borderLeft: "3px solid " + WARNING,
};

export const errorStyle: CSSProperties = {
    ...panelStyle,
    borderLeft: "3px solid " + DANGER,
};

/** Accent button surface, kept for inline text actions that are not DialogButtons. */
export const actionStyle: CSSProperties = {
    padding: "6px 16px",
    background: ACCENT_BACKGROUND,
    border: ACCENT_BORDER,
    borderRadius: RADIUS_SMALL,
    color: ACCENT,
    cursor: "pointer",
    fontSize: FONT_SIZE,
    whiteSpace: "nowrap",
};

/** One focusable news row or shortcut entry. */
export const rowStyle: CSSProperties = {
    display: "flex",
    gap: "14px",
    padding: "12px 0",
    borderTop: DIVIDER,
    cursor: "pointer",
    color: TEXT,
};

export const listStyle: CSSProperties = {
    display: "flex",
    flexDirection: "column",
    paddingBottom: "12px",
};

export const pageStyle: CSSProperties = {
    display: "flex",
    height: "100%",
    minHeight: 0,
    color: TEXT,
    padding: "16px",
    boxSizing: "border-box",
    gap: "16px",
};

export const sidebarStyle: CSSProperties = {
    width: "260px",
    flexShrink: 0,
    overflowY: "auto",
    borderRight: CARD_BORDER,
    paddingRight: "8px",
    display: "flex",
    flexDirection: "column",
    gap: "2px",
};

export const contentStyle: CSSProperties = {
    flex: 1,
    minWidth: 0,
    display: "flex",
    flexDirection: "column",
    gap: "12px",
    overflowY: "auto",
};

export const headingStyle: CSSProperties = {
    color: HEADING,
    fontSize: "18px",
    fontWeight: 600,
    lineHeight: 1.25,
};

export const sectionTitleStyle: CSSProperties = {
    color: HEADING,
    fontSize: "16px",
    fontWeight: 600,
};

export const mutedStyle: CSSProperties = {
    color: MUTED,
    fontSize: "12px",
    lineHeight: 1.45,
};

export const keyValueStyle: CSSProperties = {
    color: FAINT,
    fontSize: "11px",
    lineHeight: 1.4,
};

export const buttonRowStyle: CSSProperties = {
    display: "flex",
    gap: "8px",
    flexWrap: "wrap",
    alignItems: "center",
};

export const badgeStyle: CSSProperties = {
    display: "inline-block",
    padding: "1px 8px",
    borderRadius: "9px",
    background: ACCENT_BACKGROUND,
    border: ACCENT_BORDER,
    color: ACCENT,
    fontSize: "11px",
    fontWeight: 600,
    whiteSpace: "nowrap",
};

export const localBadgeStyle: CSSProperties = {
    ...badgeStyle,
    background: "rgba(229,160,13,0.15)",
    border: "1px solid rgba(229,160,13,0.45)",
    color: WARNING,
};

export const progressTrackStyle: CSSProperties = {
    height: 4,
    marginTop: 6,
    borderRadius: 2,
    overflow: "hidden",
    background: TRACK_BACKGROUND,
};

export const progressFillStyle: CSSProperties = {
    height: "100%",
    borderRadius: 2,
    background: ACCENT,
};

export const iconStyle: CSSProperties = {
    flex: "0 0 auto",
    width: 48,
    height: 48,
    borderRadius: RADIUS_SMALL,
    background: "rgba(0,0,0,0.25)",
    objectFit: "contain",
};

/** 0..100 completion width for progress tracks; never NaN. */
export function progressPercent(unlocked: number, total: number): number {
    if (!Number.isFinite(unlocked) || !Number.isFinite(total) || total <= 0) {
        return 0;
    }
    return Math.max(0, Math.min(100, (unlocked / total) * 100));
}
