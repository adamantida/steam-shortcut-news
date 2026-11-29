/** Typed failures shared by the API layer, resolver and UI. Pure, no Steam globals. */

export type ApiFailureKind = "auth" | "privacy" | "rate" | "server" | "network" | "http" | "parse" | "no-context";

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

function cleanBody(body: string): string {
    return redactSecrets((body || "").replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim()).slice(0, MAX_MESSAGE);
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
