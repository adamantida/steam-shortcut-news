/** Typed failures shared by the API layer, resolver and UI. Pure, no Steam globals. */

export type ApiFailureKind =
    | "auth"
    | "privacy"
    | "rate"
    | "server"
    | "network"
    | "http"
    | "parse"
    | "no-context"
    /** The plugin asked the backend for an address the proxy refuses. */
    | "invalid-url"
    /** The plugin backend failed before Steam was reached. */
    | "internal"
    /** The backend whitelist blocked the request. */
    | "not-allowed";

export type ApiFailure = {
    kind: ApiFailureKind;
    /** HTTP status, or 0 when the request never reached Steam. */
    status: number;
    message: string;
};

export type ApiResult<T> = { data: T; error: null } | { data: null; error: ApiFailure };

const MAX_MESSAGE = 240;

/** Never let an API key or token survive in a log line or a UI message. */
export function redactSecrets(value: string): string {
    return (value || "")
        .replace(/([?&](?:key|access_token|token)=)[^&\s"']+/gi, "$1")
        .replace(/\bkey=[^&\s"']+/gi, "key=");
}

/**
 * Backend reason words (forbidden, not_found, invalid_url, ...) are classification
 * hints, never user text. A legacy raw-error payload can still carry one; drop it
 * here so no path can print it verbatim when the status already explains the failure.
 */
const REASON_WORD = /^(?:forbidden|not_found|bad_request|unauthorized|invalid_url|internal|internal_error|not_allowed|rate_limited|server_error|network)$/i;

function cleanBody(body: string): string {
    const text = redactSecrets((body || "").replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim());
    // A bare JSON placeholder (an invalid AppID answers "{}") is not a message.
    if (!text || text === "{}" || text === "[]" || text === "null") {
        return "";
    }
    return REASON_WORD.test(text) ? "" : text.slice(0, MAX_MESSAGE);
}

/**
 * Classify a failed Steam request without guessing more than the payload proves.
 * 403 is deliberately broad: it can mean a rejected key, private game details,
 * or a game that is not in the library. The caller combines it with ownership.
 */
export function classifyFailure(status: number, body = ""): ApiFailure {
    const message = cleanBody(body);

    if (!status) {
        return { kind: "network", status: 0, message: message || "Steam did not answer" };
    }
    if (status === 401) {
        return { kind: "auth", status, message: message || "Steam rejected the API key" };
    }
    if (status === 403) {
        const lower = message.toLowerCase();
        if (/verify your key|key parameter|key=/.test(lower)) {
            return { kind: "auth", status, message: message || "Steam rejected the API key" };
        }
        if (lower.includes("profile is not public") || (lower.includes("game details") && lower.includes("private"))) {
            return { kind: "privacy", status, message: message || "Steam game details are private" };
        }
        return { kind: "http", status, message: message || "Steam refused the request" };
    }
    if (status === 429) {
        return { kind: "rate", status, message: message || "Steam is rate limiting requests" };
    }
    if (status >= 500) {
        return { kind: "server", status, message: message || "Steam is unavailable" };
    }
    return { kind: "http", status, message: message || "Steam request failed" };
}

/** Backend reason words that describe the proxy, not an HTTP answer. */
const REASON_KINDS: Record<string, ApiFailureKind> = {
    invalid_url: "invalid-url",
    "invalid url": "invalid-url",
    not_allowed: "not-allowed",
    "not allowed": "not-allowed",
    "blocked request": "not-allowed",
    internal: "internal",
    internal_error: "internal",
};

/**
 * A backend reason word (invalid_url / internal / not_allowed) as its own failure kind.
 * The reason itself is never user text: the message comes from the upstream body only.
 * Only an exact reason word (or one wrapped behind a prefix like "api_get: invalid_url")
 * counts, so ordinary error prose cannot hijack the kind. Returns null for HTTP-status
 * reasons, which classifyFailure handles.
 */
export function reasonFailure(reason: string, status = 0, body = ""): ApiFailure | null {
    const text = (reason || "").trim();
    if (!text) {
        return null;
    }

    const key = text.toLowerCase().replace(/\s+/g, " ");
    let kind: ApiFailureKind | null = REASON_KINDS[key] ?? null;
    if (!kind) {
        const tail = key.split(/[:;|]/).pop() ?? "";
        kind = REASON_KINDS[tail.trim()] ?? null;
    }

    if (!kind) {
        return null;
    }
    return { kind, status: status > 0 ? status : 0, message: cleanBody(body) };
}

/** Steam sometimes answers 200 with success:false and an error string. */
export function classifyPlayerPayload(error: string | undefined): ApiFailure | null {
    if (!error) {
        return null;
    }
    const lower = error.toLowerCase();
    if (lower.includes("not public") || lower.includes("private")) {
        return { kind: "privacy", status: 403, message: redactSecrets(error) };
    }
    return { kind: "http", status: 200, message: redactSecrets(error) };
}

export function parseFailure(message: string): ApiFailure {
    return { kind: "parse", status: 200, message: redactSecrets(message).slice(0, MAX_MESSAGE) };
}

export function noContextFailure(): ApiFailure {
    return { kind: "no-context", status: 0, message: "Steam account was not found" };
}

export function ok<T>(data: T): ApiResult<T> {
    return { data, error: null };
}

export function fail<T = never>(error: ApiFailure): ApiResult<T> {
    return { data: null, error };
}
