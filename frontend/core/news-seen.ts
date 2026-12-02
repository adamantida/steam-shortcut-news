/** The unread marker: the newest news post the player has seen, per shortcut AppID. */
import { warn } from "./debug";
import type { NewsItem } from "./steam";

export const SEEN_KEY = "steam-shortcut-news.seen-news";

/** The newest post already seen for one AppID. */
export type SeenEntry = { gid: string; date: number };

/** The table is bounded so a long-lived install cannot grow it forever. */
const MAX_SEEN_ENTRIES = 500;

function asPositiveAppId(value: unknown): number | null {
    return typeof value === "number" && Number.isSafeInteger(value) && value > 0 ? value : null;
}

function asGid(value: unknown): string | null {
    return typeof value === "string" ? value : null;
}

function asDate(value: unknown): number | null {
    return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;
}

/** The row identity NewsRow uses as its React key, so the marker and the list agree. */
function identity(item: NewsItem): string {
    return item.gid || item.url;
}

/**
 * Keep only complete, well-typed entries keyed by a positive AppID; never throws.
 * Entries past the cap are dropped in insertion order, the oldest first.
 */
export function sanitizeSeen(raw: unknown): Record<string, SeenEntry> {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
        return {};
    }

    const result: Record<string, SeenEntry> = {};
    let count = 0;

    for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
        if (count >= MAX_SEEN_ENTRIES) {
            break;
        }

        const appid = asPositiveAppId(Number(key));
        const entry = value && typeof value === "object" && !Array.isArray(value)
            ? (value as Record<string, unknown>)
            : null;
        if (appid === null || !entry) {
            continue;
        }

        const gid = asGid(entry.gid);
        const date = asDate(entry.date);
        if (gid === null || date === null) {
            continue;
        }

        const stored = String(appid);
        if (!Object.prototype.hasOwnProperty.call(result, stored)) {
            count += 1;
        }
        result[stored] = { gid, date };
    }

    return result;
}

function readSeenRaw(): unknown {
    try {
        const raw = localStorage.getItem(SEEN_KEY);
        return raw ? (JSON.parse(raw) as unknown) : null;
    } catch {
        return null;
    }
}

/** Read the stored table; missing, corrupt or unreadable storage answers {}. Never throws. */
export function loadSeen(): Record<string, SeenEntry> {
    return sanitizeSeen(readSeenRaw());
}

/** Persist the table. False when storage refused the write, so the caller can tell the player. */
export function saveSeen(table: Record<string, SeenEntry>): boolean {
    try {
        localStorage.setItem(SEEN_KEY, JSON.stringify(sanitizeSeen(table)));
        return true;
    } catch {
        warn("localStorage refused the seen-news write");
        return false;
    }
}

/**
 * The newest post in the list; the first one wins a date tie, null when the list
 * is empty or no post carries a usable date. The stored gid is the row identity
 * (gid, or the URL when a post has none), matching NewsRow's key.
 */
export function newestEntry(items: NewsItem[]): SeenEntry | null {
    let best: SeenEntry | null = null;

    for (const item of items) {
        if (!item || typeof item.date !== "number" || !Number.isFinite(item.date) || item.date < 0) {
            continue;
        }
        if (best === null || item.date > best.date) {
            best = { gid: identity(item), date: item.date };
        }
    }

    return best;
}

/**
 * Identities newer than the stored marker. A null marker means nothing was ever
 * seen, so the answer is empty: no badge is invented for a fresh install.
 * When the marker is still in the feed, every post above it is unread; otherwise
 * the post dates decide.
 */
export function unreadGids(items: NewsItem[], seen: SeenEntry | null): Set<string> {
    const unread = new Set<string>();
    if (!seen) {
        return unread;
    }

    const identities = items.map(identity);
    const marker = seen.gid ? identities.indexOf(seen.gid) : -1;
    if (marker >= 0) {
        for (let index = 0; index < marker; index += 1) {
            unread.add(identities[index]);
        }
        return unread;
    }

    for (const item of items) {
        if (item.date > seen.date) {
            unread.add(identity(item));
        }
    }
    return unread;
}

/**
 * Record the newest post of a shortcut as seen. False for an invalid AppID, an
 * empty list, a list with no usable date, or a refused storage write.
 */
export function markSeen(appid: number, items: NewsItem[]): boolean {
    const id = asPositiveAppId(appid);
    if (id === null || items.length === 0) {
        return false;
    }

    const newest = newestEntry(items);
    if (!newest) {
        return false;
    }

    const table = loadSeen();
    const key = String(id);
    const next: Record<string, SeenEntry> = {};
    for (const [stored, entry] of Object.entries(table)) {
        if (stored !== key) {
            next[stored] = entry;
        }
    }
    next[key] = newest;

    // Re-marking moves an AppID to the newest slot; a full table drops its oldest.
    const keys = Object.keys(next);
    for (let index = 0; index < keys.length - MAX_SEEN_ENTRIES; index += 1) {
        delete next[keys[index]];
    }

    return saveSeen(next);
}
