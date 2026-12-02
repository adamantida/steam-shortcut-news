/**
 * The one warning glyph the plugin draws inline.
 *
 * It is a plain SVG with no imports, so it renders even when a Steam module
 * failed (the error boundary uses the same drawing). A3-9: this used to be
 * copy-pasted in page.tsx and app-card.tsx.
 */
export function StatusGlyph(props: { color?: string }): JSX.Element {
    return (
        <svg
            width="18"
            height="18"
            viewBox="0 0 24 24"
            fill="none"
            aria-hidden="true"
            focusable="false"
            style={{ flexShrink: 0, color: props.color ?? "currentColor" }}
        >
            <circle cx="12" cy="12" r="9" stroke="currentColor" strokeWidth="1.6" />
            <path d="M12 7.4v6" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
            <circle cx="12" cy="16.6" r="1.1" fill="currentColor" />
        </svg>
    );
}
