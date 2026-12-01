/**
 * SteamDB patch-notes RSS (https://steamdb.info/api/PatchnotesRSS/?appid=N).
 *
 * The feed is the only public source of build numbers for a Steam game, so the
 * Updates tab reads it instead of guessing from the Steam news titles. The
 * parser is dependency-free, tolerant of a truncated or empty body, and never
 * throws: an unreadable feed is an empty list, not a crash.
 */
import type { NewsItem } from "./steam";

/** One build entry from the SteamDB feed. */
export type PatchNote = {
    /** Numeric build, "" when the feed did not carry one. */
    buildId: string;
    title: string;
    url: string;
    /** Unix seconds, 0 when the date could not be parsed. */
    date: number;
    image: string;
    /** Plain-text description, without entities or tags. */
    summary: string;
};

/** The Updates tab never needs more than this; the feed can be long. */
export const PATCH_NOTE_LIMIT = 50;

const MONTHS: Record<string, number> = {
    jan: 0,
    feb: 1,
    mar: 2,
    apr: 3,
    may: 4,
    jun: 5,
    jul: 6,
    aug: 7,
    sep: 8,
    oct: 9,
    nov: 10,
    dec: 11,
};

function codePoint(value: number): string {
    if (!Number.isFinite(value) || value <= 0 || value > 0x10ffff) {
        return "";
    }
    try {
        return String.fromCodePoint(value);
    } catch {
        return "";
    }
}

/**
 * XML/HTML entities used by the feed. Numeric entities are decoded first so a
 * literal "&amp;#39;" still ends up as the two characters it describes.
 */
export function decodeEntities(value: string): string {
    return (typeof value === "string" ? value : "")
        .replace(/&#x([0-9a-f]+);/gi, (_match, hex: string) => codePoint(Number.parseInt(hex, 16)))
        .replace(/&#([0-9]+);/g, (_match, decimal: string) => codePoint(Number.parseInt(decimal, 10)))
        .replace(/&quot;/g, '"')
        .replace(/&apos;/g, "'")
        .replace(/&nbsp;/g, " ")
        .replace(/&lt;/g, "<")
        .replace(/&gt;/g, ">")
        // Ampersand last: "&amp;lt;" is the text "&lt;", not a tag.
        .replace(/&amp;/g, "&");
}

/** Text content of the first <name> element, CDATA unwrapped. */
function tagText(block: string, name: string): string {
    const match = block.match(new RegExp("<" + name + "\\b[^>]*>([\\s\\S]*?)</" + name + ">", "i"));
    if (!match) {
        return "";
    }
    return match[1].replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1");
}

/** Tags removed, entities decoded, whitespace collapsed. */
function plainText(value: string): string {
    return decodeEntities((value || "").replace(/<[^>]*>/g, " "))
        .replace(/\s+/g, " ")
        .trim();
}

/** "build#27045800" or "SteamDB Build 27045800" -> "27045800". */
function buildIdFrom(value: string): string {
    const text = (value || "").trim();
    if (!text) {
        return "";
    }
    const bare = text.match(/^(\d{4,})$/);
    if (bare) {
        return bare[1];
    }
    const match = text.match(/build\s*#?\s*(\d{3,})/i);
    return match ? match[1] : "";
}

/**
 * RFC-822 date ("Tue, 01 Dec 2026 00:59:55 +0000") to Unix seconds.
 * 0 for anything unreadable; the tab then shows the entry without a date.
 */
export function parseRfc822(value: string): number {
    const text = (typeof value === "string" ? value : "").trim();
    if (!text) {
        return 0;
    }
    const match = text.match(
        /^(?:[A-Za-z]{3},\s*)?(\d{1,2})\s+([A-Za-z]{3})[a-z]*\s+(\d{4})\s+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(?:([+-])(\d{2}):?(\d{2})|(?:GMT|UTC|Z))?/i,
    );
    if (!match) {
        // Some feeds send an ISO date; Date.parse is the honest fallback.
        const fallback = Date.parse(text);
        return Number.isFinite(fallback) && fallback > 0 ? Math.floor(fallback / 1000) : 0;
    }

    const day = Number(match[1]);
    const month = MONTHS[match[2].toLowerCase()];
    const year = Number(match[3]);
    const hour = Number(match[4]);
    const minute = Number(match[5]);
    const second = Number(match[6] ?? "0");
    if (
        month === undefined
        || day < 1 || day > 31
        || hour > 23 || minute > 59 || second > 59
    ) {
        return 0;
    }

    let stamp = Date.UTC(year, month, day, hour, minute, second);
    const sign = match[7];
    if (sign === "+" || sign === "-") {
        const offset = (Number(match[8]) * 60 + Number(match[9])) * 60 * 1000;
        stamp -= sign === "+" ? offset : -offset;
    }
    return Number.isFinite(stamp) && stamp > 0 ? Math.floor(stamp / 1000) : 0;
}

/**
 * Parse a SteamDB patch-notes feed into build entries, newest first.
 * A broken or empty body yields [], never an exception.
 */
export function parsePatchNotes(xml: string, limit: number = PATCH_NOTE_LIMIT): PatchNote[] {
    const text = typeof xml === "string" ? xml : "";
    const max = Number.isFinite(limit) ? Math.max(0, Math.trunc(limit)) : PATCH_NOTE_LIMIT;
    if (!text || max === 0) {
        return [];
    }

    const notes: PatchNote[] = [];
    const items = text.match(/<item\b[^>]*>[\s\S]*?<\/item>/gi) ?? [];
    for (const item of items) {
        const title = plainText(tagText(item, "title"));
        const url = plainText(tagText(item, "link"));
        if (!title && !url) {
            continue;
        }
        const guid = plainText(tagText(item, "guid"));
        const description = plainText(tagText(item, "description"));
        const thumbnail = item.match(/<media:thumbnail\b[^>]*\burl\s*=\s*"([^"]*)"/i);
        notes.push({
            buildId: buildIdFrom(guid) || buildIdFrom(description),
            title,
            url,
            date: parseRfc822(plainText(tagText(item, "pubDate"))),
            image: thumbnail ? decodeEntities(thumbnail[1]).trim() : "",
            summary: description,
        });
    }

    // The feed is newest first already; sorting keeps a reordered or odd feed honest.
    notes.sort((left, right) => right.date - left.date);
    return notes.slice(0, max);
}

/** A PatchNote shaped like a Steam news item, so NewsRow can render it. */
export function patchNoteToNewsItem(note: PatchNote): NewsItem {
    return {
        gid: note.buildId ? "build#" + note.buildId : "steamdb:" + (note.url || note.title),
        title: note.title,
        url: note.url,
        contents: note.summary,
        date: note.date,
        feedname: "steamdb",
        feedlabel: "SteamDB",
    };
}
