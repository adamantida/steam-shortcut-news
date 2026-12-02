/**
 * The app page of a non-Steam shortcut shows a dashed "some information is missing" box
 * where a real game shows its news. Finding it by that dashed border keeps the plugin
 * independent of Steam's hashed class names, which change between client releases.
 *
 * The plugin only borrows that box: it marks it with the `data-shortcut-news-host`
 * attribute and one `<style>` element, so removing the attribute restores Steam's own
 * markup untouched. Steam nodes never receive inline styles from us.
 */

/** Attribute put on the borrowed placeholder box. */
export const HOST_ATTRIBUTE = "data-shortcut-news-host";

/** Attribute of the plugin's own mount point inside the borrowed box. */
export const CARD_ATTRIBUTE = "data-shortcut-news-card";

/** Id of the single style element this plugin injects into the document head. */
export const HOST_STYLE_ID = "shortcut-news-host-style";

const MIN_PLACEHOLDER_WIDTH = 240;
const MIN_PLACEHOLDER_HEIGHT = 60;
const MAX_PLACEHOLDER_TEXT = 600;

/** A cached miss is re-checked after this long even when no mutation was seen. */
const SCAN_MAX_AGE_MS = 10_000;

type PlaceholderScan = {
    /** Set by the observer; a clean scan is reused until the DOM changes. */
    dirty: boolean;
    /** Epoch milliseconds of the last full scan. */
    scannedAt: number;
    /** Kept referenced so the browser does not collect the observer. */
    observer: MutationObserver | null;
};

const scans = new WeakMap<Document, PlaceholderScan>();

/**
 * The placement watcher polls every 2 s, but the page only changes when Steam
 * adds or replaces nodes. Remember a clean scan and rescan on the next mutation
 * (or after a bounded age), instead of measuring every div on every tick.
 */
function scanState(doc: Document): PlaceholderScan | null {
    if (typeof MutationObserver === "undefined" || !doc.documentElement) {
        return null;
    }
    const known = scans.get(doc);
    if (known) {
        return known;
    }
    const state: PlaceholderScan = { dirty: true, scannedAt: 0, observer: null };
    try {
        const observer = new MutationObserver(() => {
            state.dirty = true;
        });
        observer.observe(doc.documentElement, { childList: true, subtree: true });
        state.observer = observer;
    } catch {
        return null;
    }
    scans.set(doc, state);
    return state;
}

function markScanDirty(doc: Document | null | undefined): void {
    if (!doc) {
        return;
    }
    const state = scans.get(doc);
    if (state) {
        state.dirty = true;
    }
}

/** Facts about one element, collected outside the pure predicate (frozen in docs/CONTRACTS-0.2.0.md). */
export type PlaceholderMetrics = {
    width: number;
    height: number;
    /** Computed border-style shorthand, or the joined border-*-style values. */
    borderStyle: string;
    display: string;
    visibility: string;
    /** Trimmed textContent length. */
    textLength: number;
    /** Computed position is fixed; overlays and toasts are not placeholders. */
    fixed: boolean;
};

/**
 * Pure predicate: could this element be Steam's "missing information" box?
 * Dashed border, at least 240x60, actually displayed, in normal flow and mostly empty.
 * A real game shows its news in a sizeable box; that is what the plugin is replacing.
 */
export function isPlaceholderCandidate(metrics: PlaceholderMetrics): boolean {
    if (!metrics || metrics.fixed === true) {
        return false;
    }
    if (!metrics.borderStyle || !metrics.borderStyle.toLowerCase().includes("dashed")) {
        return false;
    }
    if (!(metrics.width >= MIN_PLACEHOLDER_WIDTH) || !(metrics.height >= MIN_PLACEHOLDER_HEIGHT)) {
        return false;
    }
    if (metrics.display === "none" || metrics.visibility === "hidden" || metrics.visibility === "collapse") {
        return false;
    }
    return typeof metrics.textLength === "number" && metrics.textLength < MAX_PLACEHOLDER_TEXT;
}

const HOST_CSS = [
    `[${HOST_ATTRIBUTE}] {`,
    "    border: none !important;",
    "    padding: 0 !important;",
    "    background: transparent !important;",
    "    min-height: 0 !important;",
    "}",
    `[${HOST_ATTRIBUTE}] > :not([${CARD_ATTRIBUTE}]) {`,
    "    display: none !important;",
    "}",
].join("\n");

function report(message: string, error: unknown): void {
    try {
        console.error("[shortcut-news]", message, error);
    } catch {
        // a host without console must not break placement
    }
}

function readMetrics(node: HTMLElement, view: Window | null): PlaceholderMetrics | null {
    const style = view?.getComputedStyle(node);
    if (!style) {
        return null;
    }

    const rect = node.getBoundingClientRect();
    const borderStyle = [
        style.borderStyle,
        style.borderTopStyle,
        style.borderRightStyle,
        style.borderBottomStyle,
        style.borderLeftStyle,
    ]
        .filter(Boolean)
        .join(" ");

    return {
        width: rect.width,
        height: rect.height,
        borderStyle,
        display: style.display,
        visibility: style.visibility,
        textLength: (node.textContent ?? "").trim().length,
        fixed: style.position === "fixed",
    };
}

/**
 * The largest dashed candidate on the page, or the box this plugin already marked.
 * Preferring the marked host keeps a second watcher tick from stealing a different box.
 */
export function findPlaceholder(doc: Document): HTMLElement | null {
    try {
        const marked = doc.querySelector<HTMLElement>(`[${HOST_ATTRIBUTE}]`);
        if (marked) {
            return marked;
        }

        const scan = scanState(doc);
        if (scan && !scan.dirty && Date.now() - scan.scannedAt < SCAN_MAX_AGE_MS) {
            return null;
        }

        const view = doc.defaultView ?? null;
        let best: HTMLElement | null = null;
        let bestArea = 0;

        for (const node of Array.from(doc.querySelectorAll<HTMLElement>("div"))) {
            if (!node.isConnected) {
                continue;
            }
            const metrics = readMetrics(node, view);
            if (!metrics || !isPlaceholderCandidate(metrics)) {
                continue;
            }
            const area = metrics.width * metrics.height;
            if (area > bestArea) {
                best = node;
                bestArea = area;
            }
        }

        if (scan) {
            scan.dirty = false;
            scan.scannedAt = Date.now();
        }
        return best;
    } catch {
        // a page that is being torn down can throw while walking it
        return null;
    }
}

/** Borrow the placeholder: attribute + one shared style element, no inline styles on Steam nodes. */
export function markPlaceholder(element: HTMLElement): void {
    try {
        element.setAttribute(HOST_ATTRIBUTE, "");
        const doc = element.ownerDocument;
        if (!doc || doc.getElementById(HOST_STYLE_ID) || !doc.head) {
            return;
        }
        const style = doc.createElement("style");
        style.id = HOST_STYLE_ID;
        style.textContent = HOST_CSS;
        doc.head.appendChild(style);
    } catch (error) {
        report("could not mark the placeholder", error);
    }
}

function removeHostStyleIfUnused(doc: Document): void {
    try {
        if (doc.querySelector(`[${HOST_ATTRIBUTE}]`)) {
            return;
        }
        doc.getElementById(HOST_STYLE_ID)?.remove();
    } catch {
        // a page that is being torn down can throw while walking it
    }
}

/** Give the box back to Steam. Removing the attribute is enough; nothing inline was written. */
export function unmarkPlaceholder(element: HTMLElement | null | undefined): void {
    if (!element) {
        return;
    }
    try {
        element.removeAttribute(HOST_ATTRIBUTE);
        removeHostStyleIfUnused(element.ownerDocument);
        // The box is available again even when it never left the DOM.
        markScanDirty(element.ownerDocument);
    } catch (error) {
        report("could not restore the placeholder", error);
    }
}

/** Safety net for teardown: drop every mark and the style element from a document. */
export function restorePlaceholders(doc: Document | null | undefined): void {
    if (!doc) {
        return;
    }
    try {
        for (const node of Array.from(doc.querySelectorAll<HTMLElement>(`[${HOST_ATTRIBUTE}]`))) {
            node.removeAttribute(HOST_ATTRIBUTE);
        }
        doc.getElementById(HOST_STYLE_ID)?.remove();
        markScanDirty(doc);
    } catch {
        // the window may already be gone
    }
}
