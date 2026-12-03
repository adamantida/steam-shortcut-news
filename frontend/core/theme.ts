import type { CSSProperties } from "react";

/**
 * Colours and shapes for the plugin's own UI.
 *
 * The visual language is neutral black: surfaces carry no blue hue, the single
 * general accent is white, and gold is reserved for achievements. Steam's own
 * blue is deliberately absent from every token below — see docs/ARCHITECTURE.md
 * ("Visual layer") for the rule.
 */
export const TEXT = "#b8b6b4";
export const HEADING = "#ffffff";
export const MUTED = "#8f8f8f";
export const FAINT = "#6b6b6b";
/** The only general accent. Neutral white, not Steam blue. */
export const ACCENT = "#f3f3f3";
export const WARNING = "#e5a00d";
export const DANGER = "#ff6b6b";
export const SUCCESS = "#a4d007";
export const CARD_BACKGROUND = "rgba(0,0,0,0.2)";
export const CARD_BACKGROUND_STRONG = "rgba(17,17,17,0.96)";
export const CARD_BORDER = "1px solid rgba(255,255,255,0.1)";
export const DIVIDER = "1px solid rgba(255,255,255,0.07)";
export const ACCENT_BACKGROUND = "rgba(243,243,243,0.10)";
export const ACCENT_BORDER = "1px solid rgba(243,243,243,0.28)";
export const TRACK_BACKGROUND = "rgba(255,255,255,0.12)";
export const RADIUS = "8px";
export const RADIUS_SMALL = "4px";
export const FONT_SIZE = 13;

/* ------------------------------------------------------------------ */
/* Visual system: surfaces, accents, scales and motion.                */
/* Components should use these tokens instead of new hex values.       */
/* ------------------------------------------------------------------ */

/** The deep page/card background behind the library surfaces. */
export const SURFACE_DEEP = "#0a0a0a";
/** The raised surface of a card or the news block. */
export const SURFACE = "#141414";
/** One step lighter, for inset rows and icon cells. */
export const SURFACE_RAISED = "#1d1d1d";
/** The content panel of the redesigned plugin page (0.9.21). */
export const SURFACE_PANEL = "#101010";
/** Translucent glass for the inline card over Steam's own page. */
export const SURFACE_GLASS = "rgba(20,20,20,0.72)";
/** The floating card and the toast: nearly opaque so text stays readable. */
export const SURFACE_STRONG = "rgba(17,17,17,0.96)";

export const BORDER = "1px solid rgba(255,255,255,0.10)";
export const BORDER_SOFT = "1px solid rgba(255,255,255,0.06)";
export const BORDER_ACCENT = ACCENT_BORDER;
export const BORDER_GOLD = "1px solid rgba(228,167,74,0.45)";

/** Achievement gold: earned, rare and featured. The only hue in the palette. */
export const GOLD = "#e4a74a";
export const GOLD_BACKGROUND = "rgba(228,167,74,0.15)";

export const SHADOW = "0 10px 30px rgba(0,0,0,0.45)";
export const SHADOW_SOFT = "0 4px 14px rgba(0,0,0,0.35)";
export const HIGHLIGHT = "inset 0 1px 0 rgba(255,255,255,0.06)";

export const RADIUS_CHIP = "4px";
export const RADIUS_ICON = "6px";
export const RADIUS_CARD = "10px";
export const RADIUS_TOAST = "14px";

/** Spacing scale. */
export const SPACE = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24 } as const;

/** Type scale. */
export const TYPE = {
    caption: 10,
    meta: 11,
    body: 12,
    bodyLarge: 13,
    title: 15,
    section: 18,
    page: 24,
} as const;

/** Steam's own UI font stack, with a safe fallback. */
export const FONT_FAMILY = '"Motiva Sans", Arial, Helvetica, sans-serif';

/**
 * Stacking order of the plugin's fixed layers, lowest first. Both layers sit
 * above Steam's own chrome; the toast must stay above the floating news card,
 * because the card host is appended later and would otherwise paint over an
 * equal z-index (A3-4). Keep the toast at the largest valid z-index so no
 * Steam dialog can land between the two.
 */
export const LAYER = {
    /** The floating news card: 2147482000, above Steam's page. */
    floatingCard: 2147482000,
    /** The toast host and its card: 2147483647, the topmost plugin layer. */
    toast: 2147483647,
} as const;

/** The achievement progress gradient: champagne into achievement gold. */
export const PROGRESS_GRADIENT = "linear-gradient(90deg, #f2d7a4 0%, " + GOLD + " 100%)";

/** A soft tinted surface for the achievement summary: neutral glass, gold rim. */
export const SUMMARY_GRADIENT =
    "linear-gradient(135deg, rgba(255,255,255,0.06) 0%, rgba(228,167,74,0.10) 100%)";

/** The empty achievement icon: a neutral grey plate while the art is missing. */
export const ICON_PLACEHOLDER = "linear-gradient(to right, #3a3a3a 0%, #2b2b2b 95%)";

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
    background: PROGRESS_GRADIENT,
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

/* ------------------------------------------------------------------ */
/* Shared control input (A3-6, A3-7).                                 */
/* Every interactive Focusable uses these two helpers instead of its   */
/* own copy.                                                           */
/* ------------------------------------------------------------------ */

/**
 * Enter or Space activates a focused Steam `Focusable`. "Spacebar" is the
 * legacy key name some client builds still report.
 */
export function isActivationKey(event: { key: string }): boolean {
    return event.key === "Enter" || event.key === " " || event.key === "Spacebar";
}

/**
 * One activation per window. A `Focusable` can answer one gesture through
 * onActivate, onClick and onKeyDown, so an action with a side effect (a
 * callable, a route push, a toggle) must not run twice. Create one guard per
 * control instance: two different rows stay independent.
 *
 * `now` exists so a test can drive the clock.
 */
export function createActivationGuard(windowMs = 350): (now?: number) => boolean {
    let last = Number.NEGATIVE_INFINITY;
    return (now: number = Date.now()): boolean => {
        if (now - last < windowMs) {
            return false;
        }
        last = now;
        return true;
    };
}
