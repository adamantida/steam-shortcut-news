/** Shared domain types and pure helpers. No Steam globals, no side effects. */

/** Steam's app_type for a non-Steam shortcut. */
export const SHORTCUT_APP_TYPE = 1073741824;

/** Shortcut AppIDs carry the high bit; real store AppIDs stay below it. */
export const SHORTCUT_APPID_FLOOR = 2147483648;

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
    /**
     * Tri-state: true earned, false locked, null when no source proved the progress.
     * A renderer that shows a "0 / N" bar must gate on progressSource, not on this.
     */
    unlocked: boolean | null;
    unlockTime?: number;
    globalPercent?: number;
};

/**
 * Where personal progress came from. List-only is represented by null;
 * "plugin" is the plugin's own copy of an emulator store (#27), not the store itself.
 */
export type ProgressSource = "steam" | "emulator" | "plugin";

export type MappingSource = "manual" | "owned" | "store";

export type Mapping = {
    appid: number;
    steamAppId: number;
    name: string;
    source: MappingSource;
    /** Manual or owned matches are confirmed; store guesses are not. */
    confirmed: boolean;
    /** The store guess was checked against appdetails (name and type). */
    verified?: boolean;
};

export type Context = {
    /** Empty when the backend could not prove the signed-in account. */
    steamid64: string;
    /** True only when the backend proved this SteamID belongs to the current user. */
    steamidKnown: boolean;
    steamPath: string;
    userdataPath: string;
};

export type StoreSearchItem = {
    id: number;
    name: string;
    type: string;
    tiny_image?: string;
};

export type StoreScreenshot = {
    id: number;
    thumbnail: string;
    full: string;
};

/** Normalised appdetails payload used for match verification and the page header. */
export type AppDetails = {
    appid: number;
    name: string;
    type: string;
    headerImage: string;
    shortDescription: string;
    screenshots: StoreScreenshot[];
};

export type EmulatorAchievement = {
    earned: boolean;
    time: number;
};

/** Read-only achievement progress found in a local emulator store. */
export type EmulatorProgress = {
    /** gse, goldberg, rune, codex or onlinefix. */
    source: string;
    /** How many achievement entries the file contained. */
    entries: number;
    /** Entries read from the store, keyed by the Steam API name; locked ones may be present with earned=false. */
    earned: Record<string, EmulatorAchievement>;
    /** Other stores that had data, newest first (debug/UI note). */
    sources?: string[];
    /** True when the entries came from the plugin's own copy, not the emulator file. */
    cached?: boolean;
    /** Unix seconds of that copy, when the backend knows it. */
    updated?: number;
};

const DECORATIONS = /[\u00ae\u2122\u00a9]/g;
const APOSTROPHES = /['\u2019\u0060]/g;

/**
 * Sequals use roman numerals on Steam and arabic ones in shortcut names.
 * Single letters (i, v, x) are deliberately absent: "Mega Man X" must not
 * become "Mega Man 10", and "I Am Alive" must keep its article. A lone letter
 * can never prove a sequel, so it stays as written.
 */
const ROMAN: Record<string, string> = {
    ii: "2",
    iii: "3",
    iv: "4",
    vi: "6",
    vii: "7",
    viii: "8",
    ix: "9",
    xi: "11",
    xii: "12",
    xiii: "13",
    xiv: "14",
    xv: "15",
    xvi: "16",
    xvii: "17",
    xviii: "18",
    xix: "19",
    xx: "20",
};

function romanToken(token: string, index: number): string {
    // "I Am Alive" must keep its article; sequels put the numeral later.
    return index === 0 ? token : (ROMAN[token] ?? token);
}

/**
 * Lowercase, strip diacritics and punctuation, keep every Unicode letter.
 * Cyrillic, CJK and accented Latin names must survive matching.
 */
/**
 * Rewrite the legacy Steam community CDN host to the current one. The schema API
 * still returns steamcdn-a.akamaihd.net URLs for many apps; newer games only
 * have their achievement art on the community_assets host, so those images 404.
 */
const LEGACY_ICON = /^https?:\/\/(?:steamcdn-a\.akamaihd\.net|cdn\.akamai\.steamstatic\.com|cdn\.cloudflare\.steamstatic\.com|media\.steampowered\.com)\/steamcommunity\/public\/images\/apps\/(\d+)\/([^?#]+)([?#].*)?$/i;

export function normalizeAchievementIcon(url: string): string {
    const value = (url || "").trim();
    if (!value) {
        return "";
    }
    const match = value.match(LEGACY_ICON);
    if (match) {
        return "https://shared.fastly.steamstatic.com/community_assets/images/apps/" + match[1] + "/" + match[2] + (match[3] || "");
    }
    return value.replace(/^http:\/\//i, "https://");
}

export function normalizeName(raw: string): string {
    const cleaned = (raw || "")
        .replace(DECORATIONS, " ")
        .replace(/&/g, " and ")
        .replace(APOSTROPHES, "");

    const base = cleaned
        .normalize("NFKD")
        .replace(/[\u0300-\u036f]/g, "")
        .toLowerCase()
        .replace(/[^\p{L}\p{N}]+/gu, " ")
        .replace(/\s+/g, " ")
        .trim();

    if (!base) {
        return "";
    }

    return base
        .split(" ")
        .map((token, index) => romanToken(token, index))
        .join(" ");
}

const NOISE_WORDS: string[][] = [
    ["demo"],
    ["playtest"],
    ["beta"],
    ["supporter", "pack"],
    ["supporter", "bundle"],
    ["soundtrack"],
    ["artbook"],
    ["art", "book"],
    ["season", "pass"],
    ["expansion"],
    ["dlc"],
    ["upgrade"],
    ["sdk"],
].map((phrase) => phrase.map((word) => word.toLowerCase()));

function tokensOf(normalized: string): string[] {
    return normalized ? normalized.split(" ").filter(Boolean) : [];
}

function containsPhrase(tokens: string[], phrase: string[]): boolean {
    if (phrase.length === 0 || tokens.length < phrase.length) {
        return false;
    }
    for (let start = 0; start <= tokens.length - phrase.length; start += 1) {
        let matches = true;
        for (let offset = 0; offset < phrase.length; offset += 1) {
            if (tokens[start + offset] !== phrase[offset]) {
                matches = false;
                break;
            }
        }
        if (matches) {
            return true;
        }
    }
    return false;
}

/** Names that are almost never the game the user meant. */
export function isLikelyNoise(name: string): boolean {
    const tokens = tokensOf(normalizeName(name));
    return NOISE_WORDS.some((phrase) => containsPhrase(tokens, phrase));
}

/**
 * How much a search result looks like the shortcut name.
 * 100 exact, then prefix, inclusion and token overlap; noise results are penalised.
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

    return Math.max(0, Math.min(100, score));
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

/** Merge store searches without duplicate AppIDs; earlier entries win. */
export function mergeStoreResults(primary: StoreSearchItem[], secondary: StoreSearchItem[]): StoreSearchItem[] {
    const seen = new Set<number>();
    const merged: StoreSearchItem[] = [];

    for (const item of [...primary, ...secondary]) {
        if (!item || typeof item.id !== "number" || seen.has(item.id)) {
            continue;
        }
        seen.add(item.id);
        merged.push(item);
    }

    return merged;
}

const ENTITIES: Record<string, string> = {
    nbsp: " ",
    amp: "&",
    quot: '"',
    apos: "'",
    lt: "<",
    gt: ">",
};

function decodeEntities(value: string): string {
    return value.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (match, code: string) => {
        if (code.startsWith("#")) {
            const isHex = code[1]?.toLowerCase() === "x";
            const parsed = Number.parseInt(isHex ? code.slice(2) : code.slice(1), isHex ? 16 : 10);
            if (Number.isFinite(parsed) && parsed > 0 && parsed <= 0x10ffff) {
                try {
                    return String.fromCodePoint(parsed);
                } catch {
                    return match;
                }
            }
            return match;
        }
        return ENTITIES[code.toLowerCase()] ?? match;
    });
}

/**
 * Strip Steam's HTML/BBCode and the backslashes it leaves where block tags were.
 * News contents from the API are plain-ish text, but external feeds still carry markup.
 */
export function stripHtml(value: string): string {
    return decodeEntities(
        (value || "")
            .replace(/\\+/g, " ")
            .replace(/\[img[^\]]*\]/gi, " ")
            .replace(/\[\/?[a-z0-9*]+[^\]]*\]/gi, " ")
            .replace(/<[^>]*>/g, " "),
    )
        .replace(/\s+/g, " ")
        .trim();
}

const CLAN_IMAGE = "{STEAM_CLAN_IMAGE}";
const CLAN_LOC_IMAGE = "{STEAM_CLAN_LOC_IMAGE}";
const CLAN_BASE = "https://clan.akamai.steamstatic.com/images/";

function normalizeImageUrl(raw: string): string | null {
    let url = decodeEntities(raw.trim()).replace(/^["']|["']$/g, "");
    for (const marker of [CLAN_IMAGE, CLAN_LOC_IMAGE]) {
        if (url.startsWith(marker)) {
            url = CLAN_BASE + url.slice(marker.length).replace(/^\/+/, "");
        }
    }
    return /^https?:\/\//i.test(url) ? url : null;
}

/** First picture of a post, when the feed still contains image markup. */
export function firstImage(contents: string): string | null {
    const text = contents || "";
    const patterns = [
        /\[img[^\]]*src=["']?([^"'\]]+)/i,
        /\[img\]\s*([^\[]+?)\s*\[\/img\]/i,
        /<img[^>]+src=["']?([^"'\s>]+)/i,
    ];

    for (const pattern of patterns) {
        const match = text.match(pattern);
        if (!match) {
            continue;
        }
        const url = normalizeImageUrl(match[1]);
        if (url) {
            return url;
        }
    }

    return null;
}

/**
 * The game's store header art. The news feed only carries an image for some
 * posts (SteamDB lists and external articles have none), so this is what a row
 * falls back to. A static CDN path, no API call and no extra request.
 */
export function steamHeaderImage(appid: number | null | undefined): string {
    if (typeof appid !== "number" || !Number.isSafeInteger(appid) || appid <= 0) {
        return "";
    }
    return "https://cdn.akamai.steamstatic.com/steam/apps/" + String(appid) + "/header.jpg";
}

/** Only patch notes and changelogs belong in the Updates tab. */
export function isUpdatePost(item: NewsItem): boolean {
    const tags = (item.tags || []).map((tag) => tag.toLowerCase());
    if (tags.some((tag) => /patch|update|hotfix|changelog/.test(tag))) {
        return true;
    }

    const title = (item.title || "").toLowerCase();
    return /\b(update|patch|hotfix|changelog)\b/.test(title);
}

/**
 * Accept a raw AppID, a store URL or a steam://store link.
 * Never scrape arbitrary numbers out of free text: a wrong AppID is worse than no match.
 */
export function parseAppIdInput(value: string): number | null {
    const text = (value || "").trim();
    if (!text) {
        return null;
    }

    const fromStore = text.match(/store\.steampowered\.com\/app\/(\d+)/i);
    const fromProtocol = text.match(/^steam:\/\/store\/(\d+)/i);
    const exact = text.match(/^(\d+)$/);
    const raw = fromStore?.[1] ?? fromProtocol?.[1] ?? exact?.[1];
    if (!raw) {
        return null;
    }

    const appid = Number(raw);
    return Number.isSafeInteger(appid) && appid > 0 ? appid : null;
}

/** Shortcut detection that survives a missing appStore overview. */
export function isShortcutAppId(appid: number, appType?: number): boolean {
    if (typeof appType === "number") {
        return appType === SHORTCUT_APP_TYPE;
    }
    return Number.isFinite(appid) && appid >= SHORTCUT_APPID_FLOOR;
}
