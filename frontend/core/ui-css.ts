import {
    ACCENT,
    ACCENT_BACKGROUND,
    BORDER_ACCENT,
    GOLD,
    GOLD_BACKGROUND,
    HEADING,
    MUTED,
    PROGRESS_GRADIENT,
    SUMMARY_GRADIENT,
    SURFACE,
    SURFACE_GLASS,
    SURFACE_STRONG,
    TEXT,
    TRACK_BACKGROUND,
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

@media (prefers-reduced-motion: reduce) {
    .scn-row,
    .scn-thumb,
    .scn-icon-cell,
    .scn-tab,
    .scn-button,
    .scn-toast,
    .scn-skeleton,
    .scn-reveal,
    .scn-panel-enter,
    .scn-progress__fill,
    .scn-ach-row {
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
