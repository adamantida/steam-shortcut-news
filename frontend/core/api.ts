import { api_get, cache_clear, emulator_stamp, read_emulator_achievements } from "./backend";
import { getContext } from "./context";
import {
    classifyFailure,
    fail,
    noContextFailure,
    ok,
    parseFailure,
    reasonFailure,
    type ApiFailure,
    type ApiResult,
} from "./errors";
import { warn } from "./debug";
import { PATCH_NOTE_LIMIT, parsePatchNotes, type PatchNote } from "./rss";
import {
    mergeStoreResults,
    type AppDetails,
    type EmulatorAchievement,
    type EmulatorProgress,
    type NewsItem,
    type StoreSearchItem,
} from "./steam";

const API = "https://api.steampowered.com";
const STORE = "https://store.steampowered.com";
/** The only public source of build numbers; the backend whitelists this host. */
const STEAMDB = "https://steamdb.info/api/PatchnotesRSS/";

/** Every proxied request gives up after this long. */
const TIMEOUT_MS = 20_000;

export { getContext };

export type SchemaPayload = {
    game?: {
        availableGameStats?: {
            achievements?: Array<{
                name: string;
                defaultvalue?: number;
                hidden?: number | boolean;
                displayName?: string;
                description?: string;
                icon?: string;
                icongray?: string;
            }>;
        };
    };
};

export type PlayerPayload = {
    playerstats?: {
        success?: boolean;
        error?: string;
        achievements?: Array<{
            apiname: string;
            achieved?: number;
            unlocktime?: number;
            name?: string;
            description?: string;
        }>;
    };
};

export type GlobalPayload = {
    achievementpercentages?: {
        achievements?: Array<{ name: string; percent: string }>;
    };
};

export type OwnedGame = {
    appid: number;
    name: string;
};

export type OwnedGamesSnapshot = {
    games: OwnedGame[];
    /** False when Steam would not show the library (private game details). */
    visible: boolean;
};

type BackendEnvelope = {
    ok: boolean;
    status?: unknown;
    body?: unknown;
    error?: unknown;
    cached?: unknown;
};

class RequestTimeout extends Error {}

const inFlight = new Map<string, Promise<ApiResult<unknown>>>();

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
    return new Promise<T>((resolve, reject) => {
        const timer = setTimeout(() => reject(new RequestTimeout("Steam did not answer in time")), ms);
        promise.then(
            (value) => {
                clearTimeout(timer);
                resolve(value);
            },
            (error: unknown) => {
                clearTimeout(timer);
                reject(error);
            },
        );
    });
}

function asObject(value: unknown): Record<string, unknown> | null {
    return value !== null && typeof value === "object" && !Array.isArray(value)
        ? (value as Record<string, unknown>)
        : null;
}

function isEnvelope(value: unknown): value is BackendEnvelope {
    return asObject(value) !== null && typeof (value as { ok?: unknown }).ok === "boolean";
}

/**
 * Keep failure text free of the API key, of the request URL and of backend reason
 * words. invalid_url / internal / not_allowed become their own kinds with no text
 * of their own; everything else is classified by the HTTP status.
 */
function failureFromMessage(message: string, status?: number): ApiFailure {
    const text = (message || "").trim();
    const match = text.match(/\bhttp\s+(\d{3})\b/i);
    const resolvedStatus = typeof status === "number" && status > 0 ? status : match ? Number(match[1]) : 0;

    // Transport-level reasons only: a real HTTP status always wins over a body word.
    const reason = resolvedStatus === 0 ? reasonFailure(text) : null;
    if (reason) {
        return reason;
    }

    return classifyFailure(resolvedStatus, text);
}

/**
 * Failure from the backend envelope. The user-visible text is built from the body
 * only; the internal reason word (forbidden, not_found, internal, ...) never
 * reaches the user.
 */
function failureFromEnvelope(envelope: BackendEnvelope): ApiFailure {
    const reason = typeof envelope.error === "string" ? envelope.error : "";
    const body = typeof envelope.body === "string" ? envelope.body : "";
    const status = typeof envelope.status === "number" && envelope.status > 0 ? envelope.status : 0;

    const special = reasonFailure(reason, status, body);
    if (special) {
        return special;
    }

    return failureFromMessage(body, status);
}

function parsePayload<T>(value: unknown): ApiResult<T> {
    if (typeof value === "string") {
        const text = value.trim();
        if (!text) {
            return fail(parseFailure("Steam sent an empty answer"));
        }
        try {
            return ok(JSON.parse(text) as T);
        } catch {
            return fail(parseFailure("Steam sent malformed JSON"));
        }
    }
    if (value !== null && typeof value === "object") {
        return ok(value as T);
    }
    return fail(parseFailure("Steam sent an unexpected answer"));
}

/**
 * Envelope handling for a request whose body is not JSON: the same status and
 * reason classification as the JSON request path, but the body is handed over as
 * text. A legacy backend that returns the body itself (no envelope) still works.
 */
function interpretRaw(raw: unknown): ApiResult<string> {
    let parsed: unknown = raw;
    if (typeof raw === "string") {
        try {
            parsed = JSON.parse(raw);
        } catch {
            // Not JSON at all: this is the body (RSS, plain text).
            return ok(raw);
        }
    }

    if (isEnvelope(parsed)) {
        if (!parsed.ok) {
            return fail(failureFromEnvelope(parsed));
        }
        if (typeof parsed.body === "string") {
            return ok(parsed.body);
        }
        if (parsed.body === null || parsed.body === undefined) {
            return ok("");
        }
        // A decoded JSON body: hand it back as text so request<T> parses it exactly
        // as before, and a raw caller at least gets the JSON source.
        try {
            return ok(JSON.stringify(parsed.body));
        } catch {
            return fail(parseFailure("Steam sent an unexpected answer"));
        }
    }

    const legacy = asObject(parsed);
    if (legacy && typeof legacy.error === "string") {
        return fail(
            failureFromMessage(
                legacy.error,
                typeof legacy.status === "number" && legacy.status > 0 ? legacy.status : undefined,
            ),
        );
    }
    if (parsed !== null && typeof parsed === "object") {
        // A decoded JSON body: request<T> parses it again, so behaviour is unchanged.
        try {
            return ok(JSON.stringify(parsed));
        } catch {
            return fail(parseFailure("Steam sent an unexpected answer"));
        }
    }
    return typeof parsed === "string"
        ? ok(parsed)
        : fail(parseFailure("Steam sent an unexpected answer"));
}

/**
 * One proxied request whose body stays text (RSS, plain text). The URL contains
 * the key; it is never logged, and failure text is redacted.
 */
export async function requestRaw(url: string): Promise<ApiResult<string>> {
    const existing = inFlight.get(url);
    if (existing) {
        return existing as unknown as Promise<ApiResult<string>>;
    }

    // The backend callable, not the timeout wrapper, owns the in-flight lifetime:
    // a request that times out must not let a retry start a second backend call.
    const backendCall: Promise<unknown> = (async () => api_get({ url }))();
    const task = (async (): Promise<ApiResult<unknown>> => {
        try {
            const raw = await withTimeout(backendCall, TIMEOUT_MS);
            return interpretRaw(raw) as ApiResult<unknown>;
        } catch (error) {
            if (error instanceof RequestTimeout) {
                return fail(classifyFailure(0, "Steam did not answer within 20 seconds"));
            }
            // api_get may reject with the reason word itself; classify it instead of
            // pretending every rejection is a network problem.
            const message = error instanceof Error
                ? error.message
                : typeof error === "string"
                    ? error
                    : "";
            return fail(failureFromMessage(message.trim() || "The Steam connection is not available"));
        }
    })();

    inFlight.set(url, task);

    // A callable that never settles is released after twice the request timeout,
    // so a permanently hung backend cannot pin the entry for the whole session.
    let releaseTimer: ReturnType<typeof setTimeout> | null = null;
    const release = (): void => {
        if (releaseTimer !== null) {
            clearTimeout(releaseTimer);
            releaseTimer = null;
        }
        // clearApiCaches() may have replaced this entry with a newer request.
        if (inFlight.get(url) === task) {
            inFlight.delete(url);
        }
    };
    void backendCall.then(release, release);
    releaseTimer = setTimeout(release, TIMEOUT_MS * 2);
    (releaseTimer as unknown as { unref?: () => void }).unref?.();

    return (await task) as unknown as ApiResult<string>;
}

/**
 * One proxied JSON request: deduplicated per URL while in flight, timed out
 * after 20 s, parsed from the raw body requestRaw() already fetched.
 */
async function request<T>(url: string): Promise<ApiResult<T>> {
    const raw = await requestRaw(url);
    if (raw.error) {
        return fail(raw.error);
    }
    return parsePayload<T>(raw.data);
}

/** Clear the in-flight map and Steam's proxy cache. Never throws; false means the backend could not answer. */
export async function clearApiCaches(): Promise<boolean> {
    inFlight.clear();
    // The bridge can reject the first call while the backend warms up; retry once.
    for (let attempt = 0; attempt < 2; attempt += 1) {
        try {
            await cache_clear();
            return true;
        } catch (error) {
            // the cache callable is optional on older builds
            warn("cache clear failed:", error instanceof Error ? error.message : String(error));
        }
    }
    return false;
}

function noKeyFailure(): ApiFailure {
    return { kind: "auth", status: 401, message: "No Steam Web API key is configured" };
}

function filterApps(payload: unknown): StoreSearchItem[] {
    const value = asObject(payload);
    if (!value || !Array.isArray(value.items)) {
        return [];
    }

    const items: StoreSearchItem[] = [];
    for (const raw of value.items) {
        const item = asObject(raw);
        if (!item || item.type !== "app") {
            continue;
        }
        const id = typeof item.id === "number" && Number.isFinite(item.id) ? item.id : null;
        const name = typeof item.name === "string" ? item.name : "";
        if (id === null || !name) {
            continue;
        }
        const tiny = typeof item.tiny_image === "string" ? item.tiny_image : undefined;
        items.push(tiny ? { id, name, type: "app", tiny_image: tiny } : { id, name, type: "app" });
    }

    return items;
}

/**
 * Store search needs cc, without it Steam answers with an empty list.
 * English is searched first because shortcut names usually are the English ones;
 * the client language is merged in for localised titles.
 */
export async function searchStore(term: string, language: string): Promise<ApiResult<StoreSearchItem[]>> {
    const query = (term || "").trim();
    if (!query) {
        return ok([]);
    }

    const build = (lang: string): string =>
        `${STORE}/api/storesearch/?term=${encodeURIComponent(query)}&cc=us&l=${encodeURIComponent(lang)}`;

    const englishResult = await request<unknown>(build("english"));
    let items = filterApps(englishResult.data);
    let error = englishResult.error;

    const localLanguage = (language || "").trim();
    const wantsLocal = localLanguage.length > 0 && localLanguage.toLowerCase() !== "english";
    if (wantsLocal) {
        const localResult = await request<unknown>(build(localLanguage));
        if (localResult.error) {
            if (!error) {
                error = localResult.error;
            }
        } else {
            const localItems = filterApps(localResult.data);
            items = mergeStoreResults(items, localItems);
            if (localItems.length > 0) {
                error = null;
            }
        }
    }

    if (error && items.length === 0) {
        return fail(error);
    }
    return ok(items);
}

export async function fetchNews(
    appid: number,
    language: string,
    count = 20,
): Promise<ApiResult<NewsItem[]>> {
    const url =
        `${API}/ISteamNews/GetNewsForApp/v2/?appid=${appid}&count=${count}` +
        `&maxlength=600&format=json&l=${encodeURIComponent(language)}`;

    const result = await request<unknown>(url);
    if (result.error) {
        return fail(result.error);
    }

    const payload = asObject(result.data);
    const appnews = payload ? asObject(payload.appnews) : null;
    if (!appnews) {
        return fail(parseFailure("Steam sent an unexpected news answer"));
    }

    const rows = Array.isArray(appnews.newsitems) ? appnews.newsitems : [];
    const items: NewsItem[] = [];
    for (const raw of rows) {
        const item = asObject(raw);
        if (!item) {
            continue;
        }
        items.push({
            gid: typeof item.gid === "string" ? item.gid : typeof item.gid === "number" ? String(item.gid) : "",
            title: typeof item.title === "string" ? item.title : "",
            url: typeof item.url === "string" ? item.url : "",
            contents: typeof item.contents === "string" ? item.contents : "",
            date: typeof item.date === "number" ? item.date : 0,
            feedname: typeof item.feedname === "string" ? item.feedname : "",
            feedlabel: typeof item.feedlabel === "string" ? item.feedlabel : "",
            ...(Array.isArray(item.tags)
                ? { tags: item.tags.filter((tag): tag is string => typeof tag === "string") }
                : {}),
        });
    }
    return ok(items);
}

/** The store's own news feed: per-post pictures, the update type and the version line. */
async function fetchStoreEventsOnce(
    appid: number,
    language: string,
    count: number,
): Promise<ApiResult<NewsItem[]>> {
    const url =
        `${STORE}/events/ajaxgetpartnereventspageable/?clan_accountid=0&appid=${appid}` +
        `&offset=0&count=${count}&l=${encodeURIComponent(language || "english")}` +
        `&origin=${encodeURIComponent("https://store.steampowered.com")}`;

    const result = await request<unknown>(url);
    if (result.error) {
        return fail(result.error);
    }

    const payload = asObject(result.data);
    const rows = payload && Array.isArray(payload.events) ? payload.events : [];
    const items: NewsItem[] = [];
    for (const raw of rows) {
        const event = asObject(raw);
        if (!event) {
            continue;
        }
        const title = typeof event.event_name === "string" ? event.event_name : "";
        if (!title) {
            continue;
        }
        const body = asObject(event.announcement_body);
        const gid = typeof event.gid === "string"
            ? event.gid
            : typeof event.gid === "number"
                ? String(event.gid)
                : "";
        const date = typeof event.rtime32_start_time === "number" ? event.rtime32_start_time : 0;
        const type = typeof event.event_type === "number" ? event.event_type : 0;
        const clanid = body && typeof body.clanid === "number" ? body.clanid : 0;
        const json = jsonObject(event.jsondata);
        const image = storeEventImage(json, clanid);
        const version = localizedFirst(json, "localized_subtitle");
        items.push({
            gid,
            title,
            url: `${STORE}/news/app/${appid}/view/${gid}`,
            contents: body && typeof body.body === "string" ? body.body : "",
            date,
            feedname: "store",
            feedlabel: "",
            // The store marks hotfixes and patches (12/14) as updates.
            kind: type === 12 || type === 14 ? "update" : "news",
            ...(image ? { image } : {}),
            ...(version ? { version } : {}),
        });
    }
    return ok(items);
}

/** A JSON field that may arrive as an object or as its string form. */
function jsonObject(value: unknown): Record<string, unknown> | null {
    if (typeof value === "string") {
        try {
            return asObject(JSON.parse(value));
        } catch {
            return null;
        }
    }
    return asObject(value);
}

/** The first entry of a store-feed localized list, which arrives comma-joined. */
function localizedFirst(json: Record<string, unknown> | null, key: string): string {
    if (!json) {
        return "";
    }
    const raw = json[key];
    if (typeof raw === "string") {
        return (raw.split(",")[0] || "").trim();
    }
    if (Array.isArray(raw) && typeof raw[0] === "string") {
        return raw[0].trim();
    }
    return "";
}

/** Event pictures live under the announcement's account id, not the app id. */
function storeEventImage(json: Record<string, unknown> | null, clanid: number): string {
    const hash = localizedFirst(json, "localized_title_image") || localizedFirst(json, "localized_capsule_image");
    if (!hash || !Number.isSafeInteger(clanid) || clanid <= 0) {
        return "";
    }
    return "https://clan.akamai.steamstatic.com/images/" + String(clanid) + "/" + hash;
}

/**
 * The store's own news feed, with the localized Steam feed as a fallback for a
 * game that has no store events yet. The store feed is what carries the per-post
 * picture and the update type (#103).
 */
export async function fetchStoreNews(
    appid: number,
    language: string,
    count = 20,
): Promise<ApiResult<NewsItem[]>> {
    if (!Number.isSafeInteger(appid) || appid <= 0) {
        return ok([]);
    }
    const events = await fetchStoreEventsOnce(appid, language, count);
    if (!events.error && events.data.length > 0) {
        return events;
    }
    return fetchNews(appid, language, count);
}

/**
 * Games in the account's library, also the most reliable way to map a shortcut name.
 * visible=false means Steam withheld the list (private profile), not that it is empty.
 */
export async function fetchOwnedGames(
    apiKey: string,
    steamid64: string,
): Promise<ApiResult<OwnedGamesSnapshot>> {
    if (!apiKey) {
        return fail(noKeyFailure());
    }
    if (!steamid64) {
        return fail(noContextFailure());
    }

    const url =
        `${API}/IPlayerService/GetOwnedGames/v1/?key=${encodeURIComponent(apiKey)}` +
        `&steamid=${encodeURIComponent(steamid64)}&include_appinfo=1&include_played_free_games=1&format=json`;

    const result = await request<unknown>(url);
    if (result.error) {
        return fail(result.error);
    }

    const payload = asObject(result.data);
    const response = payload ? asObject(payload.response) : null;
    if (!response) {
        return fail(parseFailure("Steam sent an unexpected library answer"));
    }

    const rawGames = Array.isArray(response.games) ? response.games : null;
    const gameCount = typeof response.game_count === "number" ? response.game_count : null;
    if (!rawGames) {
        // Only an explicit zero is an empty library; a positive count or a
        // missing one (the private-profile shape) means the list was withheld,
        // so ownership stays unknown.
        return ok({ games: [], visible: gameCount === 0 });
    }

    const games: OwnedGame[] = [];
    for (const raw of rawGames ?? []) {
        const game = asObject(raw);
        if (!game) {
            continue;
        }
        const appid = typeof game.appid === "number" && Number.isSafeInteger(game.appid) && game.appid > 0
            ? game.appid
            : null;
        if (appid === null) {
            continue;
        }
        games.push({ appid, name: typeof game.name === "string" ? game.name : "" });
    }

    return ok({ games, visible: true });
}

export async function fetchSchema(
    apiKey: string,
    appid: number,
    language: string,
): Promise<ApiResult<SchemaPayload>> {
    if (!apiKey) {
        return fail(noKeyFailure());
    }

    const url =
        `${API}/ISteamUserStats/GetSchemaForGame/v2/?key=${encodeURIComponent(apiKey)}` +
        `&appid=${appid}&l=${encodeURIComponent(language)}&format=json`;

    const result = await request<unknown>(url);
    if (result.error) {
        return fail(result.error);
    }

    const payload = asObject(result.data);
    const game = payload ? asObject(payload.game) : null;
    if (!game) {
        return fail(parseFailure("Steam sent an unexpected schema answer"));
    }
    return ok(result.data as SchemaPayload);
}

export async function fetchPlayerStats(
    apiKey: string,
    appid: number,
    steamid64: string,
    language: string,
): Promise<ApiResult<PlayerPayload>> {
    if (!apiKey) {
        return fail(noKeyFailure());
    }
    if (!steamid64) {
        return fail(noContextFailure());
    }

    const url =
        `${API}/ISteamUserStats/GetPlayerAchievements/v1/?key=${encodeURIComponent(apiKey)}` +
        `&appid=${appid}&steamid=${encodeURIComponent(steamid64)}&l=${encodeURIComponent(language)}&format=json`;

    const result = await request<unknown>(url);
    if (result.error) {
        return fail(result.error);
    }

    const payload = asObject(result.data);
    const stats = payload ? asObject(payload.playerstats) : null;
    if (!stats) {
        return fail(parseFailure("Steam sent an unexpected achievement answer"));
    }
    return ok(result.data as PlayerPayload);
}

export async function fetchGlobalPercentages(appid: number): Promise<ApiResult<GlobalPayload>> {
    const url = `${API}/ISteamUserStats/GetGlobalAchievementPercentagesForApp/v2/?gameid=${appid}&format=json`;

    const result = await request<unknown>(url);
    if (result.error) {
        return fail(result.error);
    }

    const payload = asObject(result.data);
    const container = payload ? asObject(payload.achievementpercentages) : null;
    if (!container) {
        return fail(parseFailure("Steam sent an unexpected global stats answer"));
    }
    if (!Array.isArray(container.achievements)) {
        return ok({ achievementpercentages: { achievements: [] } });
    }
    return ok(result.data as GlobalPayload);
}

/** Store details with filters=basic; also the verification step for a store match. */
async function fetchAppDetailsOnce(
    appid: number,
    language: string,
): Promise<ApiResult<AppDetails | null>> {
    const url =
        `${STORE}/api/appdetails?appids=${appid}&l=${encodeURIComponent(language)}&filters=basic`;

    const result = await request<unknown>(url);
    if (result.error) {
        return fail(result.error);
    }

    const payload = asObject(result.data);
    const entry = payload ? asObject(payload[String(appid)]) : null;
    if (!entry) {
        return ok(null);
    }

    const data = asObject(entry.data);
    if (!data) {
        // success:false carries no data; that is a "no details", not a transport error.
        return ok(null);
    }

    const screenshots: AppDetails["screenshots"] = [];
    if (Array.isArray(data.screenshots)) {
        for (const raw of data.screenshots) {
            const shot = asObject(raw);
            if (!shot) {
                continue;
            }
            const thumbnail = typeof shot.path_thumbnail === "string" ? shot.path_thumbnail : "";
            const full = typeof shot.path_full === "string" ? shot.path_full : "";
            if (!thumbnail && !full) {
                continue;
            }
            screenshots.push({ id: typeof shot.id === "number" ? shot.id : 0, thumbnail, full });
        }
    }

    return ok({
        appid,
        name: typeof data.name === "string" ? data.name : "",
        type: typeof data.type === "string" ? data.type : "",
        headerImage: typeof data.header_image === "string" ? data.header_image : "",
        shortDescription: typeof data.short_description === "string" ? data.short_description : "",
        screenshots,
    });
}

/**
 * Store details for one AppID. Some pages return success:false for a localized
 * request (age gates, region locks), but do answer in English; that must not
 * turn a valid AppID into "no store page".
 */
export async function fetchAppDetails(
    appid: number,
    language: string,
): Promise<ApiResult<AppDetails | null>> {
    const localized = await fetchAppDetailsOnce(appid, language);
    if (localized.error) {
        return localized;
    }
    if (localized.data || (language || "").toLowerCase() === "english") {
        return localized;
    }

    const fallback = await fetchAppDetailsOnce(appid, "english");
    return fallback.data ? fallback : localized;
}

function normalizeEmulator(value: unknown): EmulatorProgress | null {
    const payload = asObject(value);
    if (!payload) {
        return null;
    }

    const source = typeof payload.source === "string" ? payload.source.trim() : "";
    if (!source) {
        return null;
    }

    // The backend counts every entry in the store, locked ones included.
    // Zero entries means the store had nothing for this game, which is "unknown", not 0/N.
    const entries =
        typeof payload.entries === "number" && Number.isSafeInteger(payload.entries) && payload.entries > 0
            ? payload.entries
            : 0;
    if (entries === 0) {
        return null;
    }

    const earnedRaw = asObject(payload.earned);
    const earned: Record<string, EmulatorAchievement> = {};
    if (earnedRaw) {
        for (const [name, raw] of Object.entries(earnedRaw)) {
            const entry = asObject(raw);
            if (!name || !entry) {
                continue;
            }
            earned[name] = {
                earned: entry.earned === true,
                time: typeof entry.time === "number" && Number.isFinite(entry.time) ? entry.time : 0,
            };
        }
    }

    const sources = Array.isArray(payload.sources)
        ? payload.sources.filter((item): item is string => typeof item === "string")
        : undefined;

    const progress: EmulatorProgress = { source, entries, earned };
    if (sources && sources.length > 0) {
        progress.sources = sources;
    }
    // 0.9.0: a copy in the plugin data root answers with source "plugin" plus
    // cached/updated, so the UI can say "plugin copy" instead of "local store".
    if (payload.cached === true) {
        progress.cached = true;
    }
    if (typeof payload.updated === "number" && Number.isSafeInteger(payload.updated) && payload.updated > 0) {
        progress.updated = payload.updated;
    }
    return progress;
}

export type EmulatorStamp = {
    /** Newest file time across the stores, 0 when none exist. */
    mtime: number;
    /** The store that owns the newest file. */
    source: string;
    /** Every store with data, newest first. */
    sources: string[];
};

function normalizeStamp(value: unknown): EmulatorStamp {
    const raw = value && typeof value === "object" ? (value as Record<string, unknown>) : {};
    const mtime = typeof raw.mtime === "number" && Number.isFinite(raw.mtime) && raw.mtime > 0 ? raw.mtime : 0;
    const source = typeof raw.source === "string" ? raw.source : "";
    const sources = Array.isArray(raw.sources)
        ? raw.sources.filter((entry): entry is string => typeof entry === "string")
        : [];
    return { mtime, source, sources };
}

/**
 * Cheap change stamp for the emulator stores. A missing callable, an invalid AppID
 * or a backend from before 0.4.0 all mean "no stamp" rather than an error.
 */
export async function fetchEmulatorStamp(appid: number): Promise<EmulatorStamp> {
    if (!Number.isSafeInteger(appid) || appid <= 0) {
        return { mtime: 0, source: "", sources: [] };
    }

    try {
        const raw = await withTimeout(Promise.resolve(emulator_stamp({ appid })), TIMEOUT_MS);
        const parsed = typeof raw === "string" ? (JSON.parse(raw) as unknown) : raw;
        return normalizeStamp(parsed);
    } catch {
        return { mtime: 0, source: "", sources: [] };
    }
}

/**
 * Emulator progress for a shortcut: the real Steam AppID first, and the shortcut
 * AppID as a fallback. GSE and Goldberg key their files by the AppID the game
 * process actually saw, which for a Steam shortcut is the shortcut AppID.
 */
export async function fetchEmulatorProgress(
    steamAppId: number,
    shortcutAppId?: number | null,
): Promise<ApiResult<EmulatorProgress | null>> {
    const real = await fetchEmulatorAchievements(steamAppId);
    // A plugin copy is a fallback, not proof that the real AppID has a store:
    // the shortcut AppID store may still hold the real progress.
    const usable =
        !real.error &&
        real.data !== null &&
        real.data.entries > 0 &&
        real.data.source !== "plugin";
    if (usable) {
        return real;
    }
    if (
        shortcutAppId
        && Number.isSafeInteger(shortcutAppId)
        && shortcutAppId > 0
        && shortcutAppId !== steamAppId
    ) {
        const fallback = await fetchEmulatorAchievements(shortcutAppId);
        if (!fallback.error && fallback.data !== null && fallback.data.entries > 0) {
            return fallback;
        }
    }
    return real;
}

export type EmulatorStampPair = {
    /** Stable string for change detection; one entry per looked-up AppID. */
    key: string;
    mtime: number;
    source: string;
    stamps: EmulatorStamp[];
};

/** Stamps for both the real and the shortcut AppID, newest first in `stamps`. */
export async function fetchEmulatorStamps(
    steamAppId: number,
    shortcutAppId?: number | null,
): Promise<EmulatorStampPair> {
    const ids = [steamAppId];
    if (
        shortcutAppId
        && Number.isSafeInteger(shortcutAppId)
        && shortcutAppId > 0
        && shortcutAppId !== steamAppId
    ) {
        ids.push(shortcutAppId);
    }

    const stamps = await Promise.all(ids.map((id) => fetchEmulatorStamp(id)));
    let best = stamps[0] ?? { mtime: 0, source: "", sources: [] };
    for (const stamp of stamps) {
        if (stamp.mtime > best.mtime) {
            best = stamp;
        }
    }

    return {
        key: stamps.map((stamp) => stamp.mtime + ":" + stamp.source).join("|"),
        mtime: best.mtime,
        source: best.source,
        stamps,
    };
}

/**
 * SteamDB patch notes for one Steam AppID, newest first.
 *
 * The backend proxy only accepts this host with the plugin's own User-Agent (a
 * browser UA gets 403) and caches the answer for 10 minutes. An invalid AppID is
 * an empty list, not an error, so the tab can fall back without inventing data.
 */
export async function fetchPatchNotes(
    appid: number,
    limit: number = PATCH_NOTE_LIMIT,
): Promise<ApiResult<PatchNote[]>> {
    if (!Number.isSafeInteger(appid) || appid <= 0) {
        return ok([]);
    }
    const result = await requestRaw(STEAMDB + "?appid=" + String(appid));
    if (result.error) {
        return fail(result.error);
    }
    return ok(parsePatchNotes(result.data, limit));
}

/**
 * Local emulator progress for a store AppID. The backend method ships with 0.3.0,
 * so a missing callable or file simply means "unknown" rather than an error.
 */
export async function fetchEmulatorAchievements(
    appid: number,
): Promise<ApiResult<EmulatorProgress | null>> {
    if (!Number.isSafeInteger(appid) || appid <= 0) {
        return ok(null);
    }

    try {
        const raw = await withTimeout(Promise.resolve(read_emulator_achievements({ appid })), TIMEOUT_MS);
        const parsed = typeof raw === "string" ? (JSON.parse(raw) as unknown) : raw;
        return ok(normalizeEmulator(parsed));
    } catch {
        return ok(null);
    }
}
