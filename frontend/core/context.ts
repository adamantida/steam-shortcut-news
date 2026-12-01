import { get_context } from "./backend";
import type { Context } from "./steam";

type RawContext = {
    steamid64?: unknown;
    steamid_known?: unknown;
    steam_path?: unknown;
    userdata_path?: unknown;
};

/** How long a failed or unknown lookup is reused before the backend is asked again. */
export const CONTEXT_RETRY_MS = 2000;

let cached: Context | null = null;
/** The last "account unknown" answer (or null after a failure), reused during the backoff. */
let lastUnknown: Context | null = null;
/** Epoch milliseconds before which a failed or unknown lookup is not retried. */
let retryAfter = 0;
/** The live client SteamID observed when the last failed or unknown attempt started. */
let attemptedWith = "";
let inFlight: Promise<Context | null> | null = null;

/**
 * The backend sends snake_case keys; the rest of the frontend speaks camelCase.
 * An empty SteamID with steamid_known=false is a valid "account unknown" context:
 * ownership and personal progress must stay unknown rather than be guessed.
 */
function toContext(value: unknown): Context | null {
    if (!value || typeof value !== "object") {
        return null;
    }

    const raw = value as RawContext;
    const steamid64 = typeof raw.steamid64 === "string" ? raw.steamid64.trim() : "";
    const knownFlag = typeof raw.steamid_known === "boolean" ? raw.steamid_known : null;
    if (!steamid64 && knownFlag !== false) {
        // No id and no explicit "unknown" marker: there is no account context at all.
        return null;
    }

    return {
        steamid64,
        // Older backends do not send steamid_known; a non-empty id is their only proof.
        steamidKnown: knownFlag ?? steamid64.length > 0,
        steamPath: typeof raw.steam_path === "string" ? raw.steam_path : "",
        userdataPath: typeof raw.userdata_path === "string" ? raw.userdata_path : "",
    };
}

/** The SteamID64 the client says is signed in right now, when it exposes one. */
function currentSteamid(): string {
    try {
        const user = (window as unknown as {
            SteamClient?: {
                User?: {
                    GetCurrentUser?: () => { steamid?: unknown } | null;
                };
            };
        }).SteamClient?.User?.GetCurrentUser?.();

        const value = user?.steamid;
        if (typeof value === "string") {
            return value.trim();
        }
        if (typeof value === "number" && Number.isFinite(value)) {
            return String(value);
        }
        // Some client versions answer with a SteamID object.
        if (value && typeof value === "object") {
            const convert = (value as { ConvertToUInt64?: () => unknown }).ConvertToUInt64;
            if (typeof convert === "function") {
                const converted = convert.call(value);
                if (typeof converted === "string") {
                    return converted.trim();
                }
                if (typeof converted === "number" && Number.isFinite(converted)) {
                    return String(converted);
                }
            }
        }
    } catch {
        // the user API is optional and may change between client versions
    }
    return "";
}

/**
 * Account context shared by the resolver and the achievement loader.
 * Only a proven account (a real SteamID with steamid_known) is cached for the session.
 * A failed or "account unknown" answer is reused for CONTEXT_RETRY_MS and then retried,
 * so an early-startup failure cannot pin ownership and progress off until Steam
 * restarts. The cache is dropped when the client reports a different signed-in
 * account, or when SteamClient.User.GetCurrentUser() starts answering.
 */
export async function getContext(): Promise<Context | null> {
    const live = currentSteamid();

    if (cached) {
        if (live && live !== cached.steamid64) {
            cached = null;
            inFlight = null;
        } else {
            return cached;
        }
    }

    // Steam started answering GetCurrentUser() after the failed attempt: that is the
    // signal that the backend can succeed now, so skip the rest of the backoff.
    const steamStartedAnswering = live !== "" && live !== attemptedWith;
    if (retryAfter > 0 && Date.now() < retryAfter && !steamStartedAnswering) {
        return lastUnknown;
    }
    if (steamStartedAnswering) {
        lastUnknown = null;
        retryAfter = 0;
    }

    if (!inFlight) {
        const liveAtStart = live;
        inFlight = (async (): Promise<Context | null> => {
            try {
                const raw = await get_context();
                const parsed = typeof raw === "string" ? (JSON.parse(raw) as unknown) : raw;
                const context = toContext(parsed);

                if (context && context.steamidKnown) {
                    // If the account changed while the backend was answering, the
                    // answer belongs to the previous user: do not cache or return it.
                    const liveNow = currentSteamid();
                    if (liveNow && context.steamid64 && liveNow !== context.steamid64) {
                        return null;
                    }
                    cached = context;
                    lastUnknown = null;
                    retryAfter = 0;
                    return context;
                }

                // An unknown account is not a proven context: keep the answer for the
                // backoff window, but never cache it as the session account.
                lastUnknown = context;
                retryAfter = Date.now() + CONTEXT_RETRY_MS;
                attemptedWith = liveAtStart;
                return context;
            } catch {
                lastUnknown = null;
                retryAfter = Date.now() + CONTEXT_RETRY_MS;
                attemptedWith = liveAtStart;
                return null;
            } finally {
                inFlight = null;
            }
        })();
    }

    return inFlight;
}

/** Compatibility alias: the UI still imports fetchContext from the API module. */
export function fetchContext(): Promise<Context | null> {
    return getContext();
}

/** Drop the cached account (used by the settings retry path and by tests). */
export function clearContextCache(): void {
    cached = null;
    lastUnknown = null;
    retryAfter = 0;
    attemptedWith = "";
    inFlight = null;
}
