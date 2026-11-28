/** Shared types and pure helpers. No Steam client globals, no side effects. */

export type NewsItem = {
    gid: string;
    title: string;
    url: string;
    contents: string;
    date: number;
    feedname: string;
    feedlabel: string;
    tags?: string[];
};

export type Achievement = {
    apiname: string;
    displayName: string;
    description: string;
    icon: string;
    icongray: string;
    hidden: boolean;
    unlocked: boolean;
    unlockTime?: number;
    globalPercent?: number;
};

export type MappingSource = "manual" | "owned" | "store";

export type Mapping = {
    appid: number;
    steamAppId: number;
    name: string;
    source: MappingSource;
    confirmed: boolean;
};

export type Context = {
    steamid64: string;
    steamPath: string;
    userdataPath: string;
};

export type StoreSearchItem = {
    id: number;
    name: string;
    type: string;
};

const DECORATIONS = /[®™©]/g;
const PUNCTUATION = /[^a-z0-9]+/g;

/** Sequels use roman numerals on Steam and arabic ones in shortcut names. */
const ROMAN = new Map<string, string>([
    ["ii", "2"],
    ["iii", "3"],
    ["iv", "4"],
    ["vi", "6"],
    ["vii", "7"],
    ["viii", "8"],
    ["ix", "9"],
    ["x", "10"],
]);

function romansToDigits(normalized: string): string {
    return normalized
        .split(" ")
        .map((token) => ROMAN.get(token) ?? token)
        .join(" ");
}

export function normalizeName(raw: string): string {
    const base = (raw || "")
        .toLowerCase()
        .replace(DECORATIONS, " ")
        .replace(/&/g, " and ")
        .replace(/['’`]/g, "")
        .replace(PUNCTUATION, " ")
        .replace(/\s+/g, " ")
        .trim();

    return romansToDigits(base);
}

const NOISE_WORDS = [
    "demo",
    "playtest",
    "beta",
    "supporter pack",
    "supporter bundle",
    "soundtrack",
    "artbook",
    "art book",
    "season pass",
    "expansion",
    "dlc",
    "upgrade",
    "sdk",
];

/** Names that are almost never the game the user meant. */
export function isLikelyNoise(name: string): boolean {
    const normalized = normalizeName(name);
    return NOISE_WORDS.some((word) => normalized.includes(word));
}

/**
 * How much a search result looks like the shortcut name.
 * 100 exact, then decreasing for prefix, inclusion and token overlap.
 */
export function scoreName(query: string, candidate: string): number {
    const a = normalizeName(query);
    const b = normalizeName(candidate);

    if (!a || !b) {
        return 0;
    }
    if (a === b) {
        return 100;
    }

    let score = 0;
    if (b.startsWith(a) || a.startsWith(b)) {
        score = 80;
    } else if (b.includes(a) || a.includes(b)) {
        score = 60;
    } else {
        const tokensA = new Set(a.split(" "));
        const tokensB = b.split(" ");
        const shared = tokensB.filter((token) => tokensA.has(token)).length;
        const ratio = shared / tokensA.size;
        score = Math.round(ratio * 50);
    }

    if (isLikelyNoise(candidate) && !isLikelyNoise(query)) {
        score -= 45;
    }

    return score;
}

/** Best candidate above a threshold, or null when nothing is convincing. */
export function pickBestMatch(query: string, items: StoreSearchItem[]): StoreSearchItem | null {
    let best: StoreSearchItem | null = null;
    let bestScore = 0;

    for (const item of items) {
        if (item.type !== "app") {
            continue;
        }
        const score = scoreName(query, item.name);
        if (score > bestScore) {
            best = item;
            bestScore = score;
        }
    }

    return bestScore >= 60 ? best : null;
}

export function stripHtml(value: string): string {
    return (value || "")
        .replace(/\[img[^\]]*\]/gi, " ")
        .replace(/\[\/?[a-z0-9*]+[^\]]*\]/gi, " ")
        .replace(/<[^>]*>/g, " ")
        .replace(/&nbsp;/g, " ")
        .replace(/&amp;/g, "&")
        .replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'")
        .replace(/&lt;/g, "<")
        .replace(/&gt;/g, ">")
        .replace(/\s+/g, " ")
        .trim();
}

const CLAN_IMAGE = "{STEAM_CLAN_IMAGE}";
const CLAN_BASE = "https://clan.akamai.steamstatic.com/images/";

/** First picture of a post, Steam puts them in the body as [img src="{STEAM_CLAN_IMAGE}/..."] */
export function firstImage(contents: string): string | null {
    const match = (contents || "").match(/\[?\s*img\s+src=["']?([^"'\]]+)/i);
    if (!match) {
        return null;
    }

    let url = match[1].trim();
    if (url.startsWith(CLAN_IMAGE)) {
        url = CLAN_BASE + url.slice(CLAN_IMAGE.length).replace(/^\/+/, "");
    }
    if (!/^https?:\/\//i.test(url)) {
        return null;
    }

    return url;
}

export function isUpdatePost(item: NewsItem): boolean {
    const tags = (item.tags || []).map((tag) => tag.toLowerCase());
    const feed = (item.feedname || "").toLowerCase();
    const title = (item.title || "").toLowerCase();

    if (feed.includes("steam_community_announcements")) {
        return true;
    }
    if (tags.some((tag) => tag.includes("patch") || tag.includes("update"))) {
        return true;
    }

    return /\b(update|patch|hotfix|changelog|season)\b/.test(title);
}
