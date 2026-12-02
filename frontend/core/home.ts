/**
 * Home shelf anchor and selection helpers for the Steam library home page.
 *
 * The home page shows a scrolling column of shelves. Steam's class hashes change
 * between client releases, so the column is found by its geometry: the tallest
 * vertically overflowing box that spans most of the window.
 */
import type { NewsItem } from "./steam";

/** One news post as it appears in a shelf, tied to the shortcut that produced it. */
export type ShelfEntry = {
    appid: number;
    name: string;
    item: NewsItem;
};

/** Routes that render the library home page. */
const HOME_ROUTES = new Set(["/", "/library/home", "/library/home/"]);

/** The home column spans at least this share of the window width. */
const MIN_WIDTH_RATIO = 0.55;
/** The home column starts right of Steam's left nav; ~22 % of the window at 1680 px. */
const MAX_LEFT_RATIO = 0.35;
/** A shelf column is taller than a single row but never taller than the viewport. */
const MIN_HEIGHT = 200;
/** Only a column that overflows enough to scroll is the shelf host. */
const MIN_OVERFLOW = 40;

/** True when the library window is on its home route. */
export function isHomeRoute(pathname: string): boolean {
    return HOME_ROUTES.has(pathname);
}

/**
 * One shelf entry per AppID: the newest post wins, the result is newest first
 * and cut to `limit`. The home shelf shows games, not every feed entry.
 */
export function pickShelfItems(entries: ShelfEntry[], limit: number): ShelfEntry[] {
    const max = Math.floor(limit);
    if (!(max > 0)) {
        return [];
    }

    const newest = new Map<number, ShelfEntry>();
    for (const entry of entries) {
        const previous = newest.get(entry.appid);
        if (!previous || entry.item.date > previous.item.date) {
            newest.set(entry.appid, entry);
        }
    }

    return Array.from(newest.values())
        .sort((left, right) => right.item.date - left.item.date)
        .slice(0, max);
}

/**
 * The scrolling home column, or null when this page has none.
 * A narrow window (the overlay browser, a torn-down document) never matches.
 */
export function findHomeContent(doc: Document | null): HTMLElement | null {
    if (!doc) {
        return null;
    }

    try {
        const view = doc.defaultView;
        if (!view) {
            return null;
        }
        const innerWidth = view.innerWidth;
        const innerHeight = view.innerHeight;
        if (innerWidth <= 0 || innerHeight <= 0) {
            return null;
        }

        let best: HTMLElement | null = null;
        let bestScrollHeight = 0;

        for (const node of Array.from(doc.querySelectorAll<HTMLElement>("div"))) {
            if (!node.isConnected || node === doc.body || node === doc.documentElement) {
                continue;
            }
            if (node.children.length === 0) {
                continue;
            }

            const rect = node.getBoundingClientRect();
            if (rect.width < innerWidth * MIN_WIDTH_RATIO || rect.left > innerWidth * MAX_LEFT_RATIO) {
                continue;
            }
            if (rect.top < 0 || rect.height < MIN_HEIGHT || rect.height > innerHeight + 1) {
                continue;
            }
            if (node.scrollHeight <= node.clientHeight + MIN_OVERFLOW) {
                continue;
            }

            if (!best || node.scrollHeight > bestScrollHeight) {
                best = node;
                bestScrollHeight = node.scrollHeight;
            }
        }

        return best;
    } catch {
        // a page that is being torn down can throw while walking it
        return null;
    }
}

/**
 * Candidate metrics for the "no home column" log line: what the page actually
 * exposed, so a client layout change can be diagnosed without a debugger.
 */
export function describeHomeLayout(doc: Document | null): string {
    if (!doc) {
        return "no document";
    }
    try {
        const view = doc.defaultView;
        const parts: string[] = [];
        if (view) {
            parts.push("viewport " + String(view.innerWidth) + "x" + String(view.innerHeight));
        }
        let shown = 0;
        for (const node of Array.from(doc.querySelectorAll<HTMLElement>("div"))) {
            if (!node.isConnected || shown >= 6) {
                continue;
            }
            if (node.scrollHeight <= node.clientHeight + 40) {
                continue;
            }
            const rect = node.getBoundingClientRect();
            if (rect.width < 200 || rect.height < 100) {
                continue;
            }
            shown += 1;
            parts.push(
                "["
                + Math.round(rect.width) + "x" + Math.round(rect.height)
                + "@" + Math.round(rect.left) + "," + Math.round(rect.top)
                + " scroll=" + node.scrollHeight + "/" + node.clientHeight
                + " kids=" + node.children.length
                + " class=" + String(node.className || "").slice(0, 40)
                + "]",
            );
        }
        return parts.join(" ");
    } catch {
        return "unreadable document";
    }
}
