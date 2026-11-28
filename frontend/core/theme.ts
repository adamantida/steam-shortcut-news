import type { CSSProperties } from "react";

/** Colours and shapes taken from the Steam desktop client, so the plugin sits in naturally. */
export const TEXT = "#b8b6b4";
export const HEADING = "#ffffff";
export const MUTED = "#8f98a0";
export const ACCENT = "#66c0f4";
export const CARD_BACKGROUND = "rgba(0,0,0,0.2)";
export const CARD_BORDER = "1px solid rgba(255,255,255,0.1)";
export const DIVIDER = "1px solid rgba(255,255,255,0.07)";

export const cardStyle: CSSProperties = {
    background: CARD_BACKGROUND,
    border: CARD_BORDER,
    borderRadius: "8px",
    padding: "16px 18px",
    color: TEXT,
    fontSize: "14px",
};

export const actionStyle: CSSProperties = {
    padding: "6px 16px",
    background: "rgba(102,192,244,0.15)",
    border: "1px solid rgba(102,192,244,0.4)",
    borderRadius: "4px",
    color: ACCENT,
    cursor: "pointer",
    fontSize: "13px",
    whiteSpace: "nowrap",
};
