import {
    ACCENT,
    ACCENT_BACKGROUND,
    BORDER,
    BORDER_ACCENT,
    GOLD,
    GOLD_BACKGROUND,
    HEADING,
    MUTED,
    PROGRESS_GRADIENT,
    SPACE,
    SUMMARY_GRADIENT,
    SURFACE,
    SURFACE_GLASS,
    SURFACE_PANEL,
    SURFACE_STRONG,
    TEXT,
    TRACK_BACKGROUND,
    TYPE,
} from "./theme";

/**
 * The plugin's own stylesheet.
 *
 * Inline styles cannot express hover, focus or keyframes, and Steam's hashed
 * CSS modules change between client releases. This sheet only defines
 * `scn-`-prefixed classes, so nothing can leak into Steam's own UI. It is
 * injected once per document and removed when the plugin unmounts.
 *
 * The colours are interpolated from `theme.ts` on purpose: the palette used to
 * be duplicated as hex values here, which is how the style sheet kept Steam's
 * blue after the theme moved to neutral black.
 */

export const UI_STYLE_ID = "shortcut-news-ui-style";

export const UI_CSS = `
.scn-card {
    background: ${SURFACE};
    border: 1px solid rgba(255, 255, 255, 0.10);
    border-radius: 10px;
    color: ${TEXT};
}
.scn-card--glass { background: ${SURFACE_GLASS}; }
.scn-card--strong {
    background: ${SURFACE_STRONG};
    box-shadow: 0 10px 30px rgba(0, 0, 0, 0.45);
}
.scn-card--highlight { background: ${SUMMARY_GRADIENT}; }

.scn-row {
    border-radius: 6px;
    transition: background-color 160ms cubic-bezier(0.2, 0.7, 0.3, 1),
        transform 160ms cubic-bezier(0.2, 0.7, 0.3, 1);
}
.scn-row,
.scn-row * {
    /* The library document centers the borrowed placeholder's text. */
    text-align: left !important;
}
.scn-row:hover { background: rgba(255, 255, 255, 0.04); }
.scn-row:focus-visible { outline: 2px solid ${ACCENT}; outline-offset: 2px; }

.scn-thumb {
    border-radius: 6px;
    overflow: hidden;
    border: 1px solid rgba(255, 255, 255, 0.08);
    transition: transform 200ms cubic-bezier(0.2, 0.7, 0.3, 1);
}
.scn-row:hover .scn-thumb { transform: scale(1.02); }

.scn-icon-cell {
    border-radius: 6px;
    transition: transform 160ms cubic-bezier(0.2, 0.7, 0.3, 1),
        box-shadow 160ms cubic-bezier(0.2, 0.7, 0.3, 1),
        opacity 160ms linear;
}
.scn-icon-cell--unlocked:hover {
    transform: translateY(-1px) scale(1.05);
    box-shadow: 0 0 0 1px rgba(228, 167, 74, 0.55);
}
.scn-icon-cell--locked { opacity: 0.45; filter: grayscale(1); }
.scn-icon-cell--locked:hover { opacity: 0.7; }

.scn-chip {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 1px 8px;
    border-radius: 4px;
    font-size: 10px;
    font-weight: 600;
    letter-spacing: 0.8px;
    text-transform: uppercase;
    white-space: nowrap;
}
.scn-chip--accent {
    color: ${ACCENT};
    background: ${ACCENT_BACKGROUND};
    border: ${BORDER_ACCENT};
}
.scn-chip--gold {
    color: ${GOLD};
    background: ${GOLD_BACKGROUND};
    border: 1px solid rgba(228, 167, 74, 0.45);
}

.scn-tab {
    position: relative;
    cursor: pointer;
    transition: color 160ms cubic-bezier(0.2, 0.7, 0.3, 1);
}
.scn-tab::after {
    content: "";
    position: absolute;
    left: 0;
    right: 0;
    bottom: -1px;
    height: 2px;
    background: transparent;
    transition: background-color 160ms cubic-bezier(0.2, 0.7, 0.3, 1);
}
.scn-tab--active::after { background: ${ACCENT}; }
.scn-tab:hover { color: ${HEADING}; }

.scn-button {
    border-radius: 4px;
    transition: background-color 160ms linear, border-color 160ms linear,
        color 160ms linear, transform 160ms cubic-bezier(0.2, 0.7, 0.3, 1);
}
.scn-button:hover { transform: translateY(-1px); }

.scn-divider {
    height: 1px;
    background: linear-gradient(90deg, transparent, rgba(255, 255, 255, 0.10), transparent);
}

.scn-skeleton {
    border-radius: 6px;
    background: linear-gradient(
        90deg,
        rgba(255, 255, 255, 0.04) 25%,
        rgba(255, 255, 255, 0.08) 37%,
        rgba(255, 255, 255, 0.04) 63%
    );
    background-size: 400% 100%;
    animation: scn-shimmer 1.4s ease infinite;
}

.scn-scroll {
    scrollbar-width: thin;
    scrollbar-color: rgba(255, 255, 255, 0.16) transparent;
}
.scn-scroll::-webkit-scrollbar { width: 8px; height: 8px; }
.scn-scroll::-webkit-scrollbar-thumb {
    background: rgba(255, 255, 255, 0.16);
    border-radius: 4px;
}
.scn-scroll::-webkit-scrollbar-track { background: transparent; }

.scn-toast { animation: scn-toast-in 220ms cubic-bezier(0.2, 0.7, 0.3, 1) both; }
.scn-toast--out { animation: scn-toast-out 140ms ease-in both; }

@keyframes scn-toast-in {
    from { transform: translateX(28px) scale(0.97); opacity: 0; }
    to { transform: none; opacity: 1; }
}
@keyframes scn-toast-out {
    from { transform: none; opacity: 1; }
    to { transform: translateX(20px) scale(0.98); opacity: 0; }
}
@keyframes scn-shimmer {
    0% { background-position: 100% 0; }
    100% { background-position: 0 0; }
}

.scn-shelf {
    display: flex;
    gap: 12px;
    min-width: 0;
    /* The row must not contribute its tile width to the card's intrinsic size. */
    contain: inline-size;
    overflow-x: auto;
    padding-bottom: 4px;
    scrollbar-width: none;
}
.scn-shelf::-webkit-scrollbar { display: none; }

.scn-news-list,
.scn-news-list * {
    /* The borrowed placeholder centers its text; the list is its own layout. */
    text-align: left !important;
}

.scn-date-group {
    padding: 10px 10px 4px;
    color: ${MUTED};
    font-size: 10px;
    font-weight: 600;
    letter-spacing: 0.6px;
    text-transform: uppercase;
    border-bottom: 1px solid rgba(255, 255, 255, 0.06);
}

/* Achievement list (0.9.20): grouped rows shared by the plugin page and the
   game-page right column. Motion is short, runs on mount and hover only, and
   every class below is disabled by the reduced-motion block at the end. */
.scn-reveal {
    animation: scn-reveal 260ms cubic-bezier(0.2, 0.7, 0.3, 1) both;
    animation-delay: calc(var(--scn-index, 0) * 36ms);
}
@keyframes scn-reveal {
    from { opacity: 0; transform: translateY(6px); }
    to { opacity: 1; transform: none; }
}

.scn-panel-enter {
    animation: scn-panel-enter 300ms cubic-bezier(0.2, 0.7, 0.3, 1) both;
}
@keyframes scn-panel-enter {
    from { opacity: 0; transform: translateY(8px); }
    to { opacity: 1; transform: none; }
}

.scn-progress {
    height: 6px;
    border-radius: 4px;
    background: ${TRACK_BACKGROUND};
    overflow: hidden;
}
.scn-progress__fill {
    height: 100%;
    border-radius: 4px;
    background: ${PROGRESS_GRADIENT};
    box-shadow: 0 0 12px rgba(228, 167, 74, 0.35);
    transform-origin: left center;
    animation: scn-progress-in 700ms cubic-bezier(0.2, 0.7, 0.3, 1) both;
    transition: width 400ms cubic-bezier(0.2, 0.7, 0.3, 1);
}
@keyframes scn-progress-in {
    from { transform: scaleX(0); }
    to { transform: scaleX(1); }
}

.scn-ach-group {
    display: flex;
    align-items: baseline;
    gap: 6px;
    padding: 10px 8px 4px;
    color: ${MUTED};
    font-size: 10px;
    font-weight: 600;
    letter-spacing: 0.8px;
    text-transform: uppercase;
    border-bottom: 1px solid rgba(255, 255, 255, 0.06);
}
/* The header already draws the rule; the first row must not double it. */
.scn-ach-group + .scn-ach-row { border-top: none; }

.scn-ach-row {
    display: flex;
    align-items: flex-start;
    gap: 12px;
    min-width: 0;
    padding: 10px 8px;
    border-top: 1px solid rgba(255, 255, 255, 0.06);
    border-radius: 6px;
    transition: background-color 160ms cubic-bezier(0.2, 0.7, 0.3, 1);
}
.scn-ach-row:hover { background: rgba(255, 255, 255, 0.035); }

.scn-ach-row__title {
    color: ${HEADING};
    font-size: 13px;
    font-weight: 600;
    line-height: 1.35;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
}
.scn-ach-row__desc {
    display: -webkit-box;
    margin-top: 2px;
    color: ${TEXT};
    font-size: 12px;
    line-height: 1.4;
    -webkit-line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
}
.scn-ach-row__meta {
    display: flex;
    align-items: baseline;
    gap: 8px;
    flex-wrap: wrap;
    margin-top: 4px;
    color: ${MUTED};
    font-size: 11px;
    line-height: 1.4;
}
.scn-ach-row__right {
    display: flex;
    flex-direction: column;
    align-items: flex-end;
    gap: 2px;
    flex: 0 0 auto;
    max-width: 45%;
    color: ${MUTED};
    font-size: 11px;
    line-height: 1.4;
    text-align: right;
    white-space: nowrap;
}

/* ------------------------------------------------------------------ */
/* 0.9.21: rare achievements, the page hero and the redesigned shell. */
/* Gold stays the only hue; everything below is CSS-only (no particles). */
/* ------------------------------------------------------------------ */

@property --scn-rare-angle {
    syntax: "<angle>";
    initial-value: 0deg;
    inherits: false;
}

.scn-rare-row {
    position: relative;
    isolation: isolate;
    border-radius: 8px;
    background: linear-gradient(90deg, rgba(228, 167, 74, 0.07) 0%, rgba(228, 167, 74, 0.02) 60%, transparent 100%);
    box-shadow: 0 0 18px rgba(228, 167, 74, 0.10), inset 0 0 0 1px rgba(228, 167, 74, 0.16);
    /* The aura and rays must escape the row; the shimmer gets its own clip. */
    overflow: visible;
}
.scn-rare-row::before {
    content: "";
    position: absolute;
    inset: 0;
    z-index: 1;
    padding: 1px;
    border-radius: inherit;
    background: conic-gradient(
        from var(--scn-rare-angle),
        transparent 0deg,
        ${GOLD} 55deg,
        transparent 130deg,
        transparent 360deg
    );
    -webkit-mask: linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0);
    -webkit-mask-composite: xor;
    mask-composite: exclude;
    animation: scn-rare-border 7s linear infinite;
    pointer-events: none;
}
/* The shimmer lives in a child so the row itself can show the aura/rays. */
.scn-rare-shimmer {
    position: absolute;
    inset: 0;
    z-index: -1;
    border-radius: inherit;
    overflow: hidden;
    pointer-events: none;
}
.scn-rare-shimmer::after {
    content: "";
    position: absolute;
    inset: 0;
    background: linear-gradient(105deg, transparent 35%, rgba(255, 255, 255, 0.12) 50%, transparent 65%);
    transform: translateX(-130%);
}
.scn-rare-row:hover .scn-rare-shimmer::after {
    animation: scn-rare-shimmer 2.6s linear infinite;
}
/* Same specificity as scn-ach-row:hover, defined later: keep the gold tint. */
.scn-rare-row:hover {
    background: linear-gradient(90deg, rgba(228, 167, 74, 0.11) 0%, rgba(228, 167, 74, 0.04) 60%, transparent 100%);
    box-shadow: 0 0 28px rgba(228, 167, 74, 0.22), inset 0 0 0 1px rgba(228, 167, 74, 0.38);
}
@keyframes scn-rare-border {
    to { --scn-rare-angle: 360deg; }
}
@keyframes scn-rare-shimmer {
    from { transform: translateX(-130%); }
    to { transform: translateX(130%); }
}

.scn-rare-icon {
    position: relative;
    display: inline-flex;
    isolation: isolate;
    border-radius: 8px;
}
.scn-rare-icon::before {
    content: "";
    position: absolute;
    inset: -8px;
    z-index: -1;
    border-radius: 50%;
    background: radial-gradient(
        circle,
        rgba(228, 167, 74, 0.40) 0%,
        rgba(228, 167, 74, 0.12) 45%,
        transparent 70%
    );
    animation: scn-rare-pulse 2.4s ease-in-out infinite;
    pointer-events: none;
}
.scn-rare-icon--rays::after {
    content: "";
    position: absolute;
    inset: -16px;
    z-index: -2;
    border-radius: 50%;
    background: repeating-conic-gradient(
        from 0deg,
        rgba(228, 167, 74, 0.55) 0deg 2.5deg,
        transparent 2.5deg 30deg
    );
    /* The band starts outside the icon: 48px icon -> 80px box, rays 25–38px. */
    -webkit-mask: radial-gradient(circle, transparent 63%, #000 64%, #000 96%, transparent 97%);
    mask: radial-gradient(circle, transparent 63%, #000 64%, #000 96%, transparent 97%);
    animation: scn-rare-spin 14s linear infinite;
    opacity: 0.85;
    pointer-events: none;
}
@keyframes scn-rare-pulse {
    0%, 100% { opacity: 0.55; transform: scale(0.96); }
    50% { opacity: 1; transform: scale(1.04); }
}
@keyframes scn-rare-spin {
    to { transform: rotate(360deg); }
}

.scn-rare-badge {
    position: relative;
    padding-left: 15px;
}
.scn-rare-badge::before {
    content: "";
    position: absolute;
    left: 5px;
    top: 50%;
    width: 4px;
    height: 4px;
    margin-top: -2px;
    border-radius: 50%;
    background: ${GOLD};
    box-shadow: 0 0 6px ${GOLD};
    animation: scn-rare-pulse 2.4s ease-in-out infinite;
}

.scn-summary-rare {
    background:
        radial-gradient(circle at 88% 18%, rgba(228, 167, 74, 0.14), transparent 55%),
        ${SUMMARY_GRADIENT};
}
.scn-rare-featured {
    background: linear-gradient(135deg, rgba(228, 167, 74, 0.10) 0%, rgba(20, 20, 20, 0.6) 100%);
    box-shadow: 0 0 20px rgba(228, 167, 74, 0.12), inset 0 0 0 1px rgba(228, 167, 74, 0.18);
}

.scn-progress__fill {
    position: relative;
    overflow: hidden;
}
.scn-progress__fill::after {
    content: "";
    position: absolute;
    inset: 0;
    background: linear-gradient(90deg, transparent, rgba(255, 255, 255, 0.28), transparent);
    transform: translateX(-100%);
    animation: scn-progress-shimmer 3.2s linear infinite;
    pointer-events: none;
}
@keyframes scn-progress-shimmer {
    to { transform: translateX(100%); }
}

.scn-page-hero {
    position: relative;
    isolation: isolate;
    overflow: hidden;
    border: ${BORDER};
    border-radius: 14px;
    background: ${SURFACE};
    min-height: 190px;
}
.scn-page-hero__art {
    position: absolute;
    inset: 0;
    z-index: -2;
    background-size: cover;
    background-position: center;
    filter: saturate(0.85) brightness(0.5);
    transform: scale(1.03);
}
.scn-page-hero__shade {
    position: absolute;
    inset: 0;
    z-index: -1;
    background:
        linear-gradient(90deg, rgba(10, 10, 10, 0.96) 0%, rgba(10, 10, 10, 0.72) 48%, rgba(10, 10, 10, 0.22) 100%),
        linear-gradient(0deg, rgba(10, 10, 10, 0.92) 0%, transparent 55%);
}
.scn-page-hero__body {
    position: relative;
    display: flex;
    align-items: flex-end;
    gap: ${SPACE.lg}px;
    min-height: 190px;
    padding: ${SPACE.xl}px;
    box-sizing: border-box;
}
.scn-page-hero__cover {
    width: 96px;
    height: 96px;
    flex: 0 0 auto;
    border: ${BORDER};
    border-radius: 10px;
    object-fit: cover;
    box-shadow: 0 10px 30px rgba(0, 0, 0, 0.45);
}
.scn-page-hero__title {
    color: ${HEADING};
    font-size: ${TYPE.page}px;
    font-weight: 700;
    line-height: 1.1;
}
.scn-page-hero__stats {
    display: flex;
    align-items: center;
    gap: ${SPACE.sm}px;
    flex-wrap: wrap;
}
.scn-page-hero__ring-wrap {
    position: relative;
    width: 76px;
    height: 76px;
    flex: 0 0 auto;
}
.scn-page-hero__ring {
    position: absolute;
    inset: 0;
    border-radius: 50%;
    background: conic-gradient(${GOLD} var(--scn-ring, 0%), rgba(255, 255, 255, 0.10) 0);
    -webkit-mask: radial-gradient(farthest-side, transparent calc(100% - 6px), #000 calc(100% - 5px));
    mask: radial-gradient(farthest-side, transparent calc(100% - 6px), #000 calc(100% - 5px));
}
.scn-page-hero__ring-text {
    position: absolute;
    inset: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    color: ${HEADING};
    font-size: ${TYPE.body}px;
    font-weight: 600;
}

.scn-tabs {
    position: sticky;
    top: 0;
    z-index: 5;
    display: inline-flex;
    gap: 4px;
    padding: 4px;
    border: ${BORDER};
    border-radius: 10px;
    background: rgba(20, 20, 20, 0.92);
    backdrop-filter: blur(10px);
}
.scn-tab-pill {
    padding: 7px 14px;
    border-radius: 7px;
    color: ${MUTED};
    font-size: ${TYPE.bodyLarge}px;
    font-weight: 500;
    cursor: pointer;
    transition: background-color 160ms cubic-bezier(0.2, 0.7, 0.3, 1),
        color 160ms cubic-bezier(0.2, 0.7, 0.3, 1);
}
.scn-tab-pill:hover {
    color: ${HEADING};
    background: rgba(255, 255, 255, 0.04);
}
.scn-tab-pill--active {
    color: ${HEADING};
    background: rgba(255, 255, 255, 0.10);
    box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.12);
}

.scn-page-panel {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    padding: ${SPACE.lg}px;
    border: ${BORDER};
    border-radius: 14px;
    background: ${SURFACE_PANEL};
    box-sizing: border-box;
}

.scn-service {
    margin-top: ${SPACE.sm}px;
    padding-top: ${SPACE.sm}px;
    border-top: 1px solid rgba(255, 255, 255, 0.06);
}
.scn-service__toggle {
    display: flex;
    align-items: center;
    gap: 6px;
    color: ${MUTED};
    font-size: ${TYPE.meta}px;
    cursor: pointer;
}
.scn-service__dot {
    width: 5px;
    height: 5px;
    border-radius: 50%;
    background: ${GOLD};
    box-shadow: 0 0 6px ${GOLD};
    animation: scn-rare-pulse 2.4s ease-in-out infinite;
}
.scn-service__body {
    margin-top: ${SPACE.sm}px;
    animation: scn-reveal 220ms cubic-bezier(0.2, 0.7, 0.3, 1) both;
}

.scn-hero-enter {
    animation: scn-hero-enter 420ms cubic-bezier(0.2, 0.7, 0.3, 1) both;
}
@keyframes scn-hero-enter {
    from { opacity: 0; transform: translateY(10px) scale(0.995); }
    to { opacity: 1; transform: none; }
}
.scn-page-enter {
    animation: scn-page-enter 300ms cubic-bezier(0.2, 0.7, 0.3, 1) both;
}
@keyframes scn-page-enter {
    from { opacity: 0; transform: translateY(8px); }
    to { opacity: 1; transform: none; }
}
.scn-tab-panel {
    animation: scn-tab-panel 240ms cubic-bezier(0.2, 0.7, 0.3, 1) both;
}
@keyframes scn-tab-panel {
    from { opacity: 0; transform: translateY(6px); }
    to { opacity: 1; transform: none; }
}

@media (prefers-reduced-motion: reduce) {
    .scn-row,
    .scn-thumb,
    .scn-icon-cell,
    .scn-tab,
    .scn-tab-pill,
    .scn-button,
    .scn-toast,
    .scn-skeleton,
    .scn-reveal,
    .scn-panel-enter,
    .scn-progress__fill,
    .scn-ach-row,
    .scn-rare-row::before,
    .scn-rare-shimmer::after,
    .scn-rare-icon::before,
    .scn-rare-icon::after,
    .scn-rare-badge::before,
    .scn-progress__fill::after,
    .scn-service__dot,
    .scn-hero-enter,
    .scn-page-enter,
    .scn-tab-panel {
        transition: none !important;
        animation: none !important;
    }
    .scn-row:hover .scn-thumb,
    .scn-icon-cell--unlocked:hover,
    .scn-button:hover,
    .scn-reveal,
    .scn-panel-enter,
    .scn-progress__fill {
        transform: none !important;
    }
    /* The moving border becomes a quiet static gold outline. */
    .scn-rare-row::before {
        background: none;
        -webkit-mask: none;
        mask: none;
        box-shadow: inset 0 0 0 1px rgba(228, 167, 74, 0.35);
    }
    .scn-rare-shimmer,
    .scn-rare-icon--rays::after,
    .scn-progress__fill::after {
        display: none;
    }
    .scn-rare-icon::before {
        opacity: 0.8;
        transform: none;
    }
    .scn-rare-badge::before,
    .scn-service__dot {
        opacity: 1;
        transform: none;
    }
}
`;

type StyleDocument = {
    head?: { appendChild(node: unknown): void } | null;
    getElementById(id: string): { remove(): void } | null;
    createElement(tag: string): { id: string; textContent: string };
};

/** Add the plugin stylesheet to one document, at most once. */
export function ensureUiStyles(doc: Document | null | undefined): void {
    const target = doc as unknown as StyleDocument | null | undefined;
    try {
        if (!target || !target.head || target.getElementById(UI_STYLE_ID)) {
            return;
        }
        const style = target.createElement("style");
        style.id = UI_STYLE_ID;
        style.textContent = UI_CSS;
        target.head.appendChild(style);
    } catch {
        // a document that is being torn down can throw
    }
}

/** Remove the stylesheet from one document, if it is still there. */
export function removeUiStyles(doc: Document | null | undefined): void {
    try {
        (doc as unknown as StyleDocument | null | undefined)?.getElementById(UI_STYLE_ID)?.remove();
    } catch {
        // the document may already be gone
    }
}
