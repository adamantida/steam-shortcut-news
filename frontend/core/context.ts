import { get_context } from "./backend";
import type { Context } from "./steam";

type RawContext = {
    steamid64?: unknown;
    steamid_known?: unknown;
    steam_path?: unknown;
    userdata_path?: unknown;
};

let cached: Context | null = null;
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
 * Success is cached for the session; a failure is not, so the next caller retries.
 * The cache is dropped when the client reports a different signed-in account, so a
 * "Switch User" inside the same plugin realm cannot serve the previous account.
 */
export async function getContext(): Promise<Context | null> {
    if (cached) {
        const live = currentSteamid();
        if (live && live !== cached.steamid64) {
            cached = null;
            inFlight = null;
        } else {
            return cached;
        }
    }

    if (!inFlight) {
        inFlight = (async (): Promise<Context | null> => {
            try {
                const raw = await get_context();
                const parsed = typeof raw === "string" ? (JSON.parse(raw) as unknown) : raw;
                const context = toContext(parsed);

                if (context) {
                    // If the account changed while the backend was answering, the
                    // answer belongs to the previous user: do not cache or return it.
                    const live = currentSteamid();
                    if (live && context.steamid64 && live !== context.steamid64) {
                        return null;
                    }
                    cached = context;
                }
                return context;
            } catch {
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
    inFlight = null;
}
