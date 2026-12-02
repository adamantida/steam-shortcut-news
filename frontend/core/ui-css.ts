import {
    ACCENT,
    ACCENT_BACKGROUND,
    BORDER_ACCENT,
    GOLD,
    GOLD_BACKGROUND,
    HEADING,
    SUMMARY_GRADIENT,
    SURFACE,
    SURFACE_DEEP,
    SURFACE_GLASS,
    SURFACE_STRONG,
    TEXT,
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

.scn-media-row {
    display: flex;
    gap: 8px;
    min-width: 0;
    contain: inline-size;
    overflow-x: auto;
    padding-bottom: 4px;
    scrollbar-width: none;
}
.scn-media-row::-webkit-scrollbar { display: none; }

.scn-media-tile {
    position: relative;
    flex-shrink: 0;
    overflow: hidden;
    border-radius: 6px;
    border: 1px solid rgba(255, 255, 255, 0.08);
    background: ${SURFACE_DEEP};
    cursor: pointer;
}
.scn-media-tile img { display: block; width: 100%; height: 100%; object-fit: cover; }
.scn-media-tile:focus-visible { outline: 2px solid ${ACCENT}; outline-offset: 2px; }
.scn-media-play {
    position: absolute;
    inset: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    background: rgba(0, 0, 0, 0.25);
}
.scn-media-play::before {
    content: "";
    width: 0;
    height: 0;
    border-left: 14px solid rgba(255, 255, 255, 0.92);
    border-top: 9px solid transparent;
    border-bottom: 9px solid transparent;
    filter: drop-shadow(0 1px 3px rgba(0, 0, 0, 0.8));
}

@media (prefers-reduced-motion: reduce) {
    .scn-row,
    .scn-thumb,
    .scn-icon-cell,
    .scn-tab,
    .scn-button,
    .scn-toast,
    .scn-skeleton {
        transition: none !important;
        animation: none !important;
    }
    .scn-row:hover .scn-thumb,
    .scn-icon-cell--unlocked:hover,
    .scn-button:hover {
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
