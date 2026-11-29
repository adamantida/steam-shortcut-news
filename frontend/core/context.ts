import { get_context } from "./backend";
import type { Context } from "./steam";

type RawContext = {
    steamid64?: unknown;
    steam_path?: unknown;
    userdata_path?: unknown;
};

let cached: Context | null = null;
let inFlight: Promise<Context | null> | null = null;

/** The backend sends snake_case keys; the rest of the frontend speaks camelCase. */
function toContext(value: unknown): Context | null {
    if (!value || typeof value !== "object") {
        return null;
    }

    const raw = value as RawContext;
    const steamid64 = typeof raw.steamid64 === "string" ? raw.steamid64.trim() : "";
    if (!steamid64) {
        return null;
    }

    return {
        steamid64,
        steamPath: typeof raw.steam_path === "string" ? raw.steam_path : "",
        userdataPath: typeof raw.userdata_path === "string" ? raw.userdata_path : "",
    };
}

/**
 * Account context shared by the resolver and the achievement loader.
 * Success is cached for the session; a failure is not, so the next caller retries.
 */
export async function getContext(): Promise<Context | null> {
    if (cached) {
        return cached;
    }

    if (!inFlight) {
        inFlight = (async (): Promise<Context | null> => {
            try {
                const raw = await get_context();
                const parsed = typeof raw === "string" ? (JSON.parse(raw) as unknown) : raw;
                const context = toContext(parsed);
                if (context) {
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

/** Drop the cached account (used by tests and a manual retry path). */
export function clearContextCache(): void {
    cached = null;
    inFlight = null;
}
