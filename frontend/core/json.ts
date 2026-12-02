/**
 * Neutral accessors for JSON answers from the Lua bridge.
 *
 * A callable answers with JSON text or with a decoded table depending on the
 * Millennium build, so every module used to carry its own parse/asText/asNumber
 * copy. These helpers return a neutral value instead of throwing: an unreadable
 * answer is "unknown", never a crash.
 */

/** A decoded object, or null for text that is not a JSON object. */
export function parseObject(value: unknown): Record<string, unknown> | null {
    try {
        const raw = typeof value === "string" ? (JSON.parse(value) as unknown) : value;
        return raw !== null && typeof raw === "object" && !Array.isArray(raw)
            ? (raw as Record<string, unknown>)
            : null;
    } catch {
        return null;
    }
}

/** A string field, or "" for anything else. */
export function asText(value: unknown): string {
    return typeof value === "string" ? value : "";
}

/** A non-negative finite number, or 0. */
export function asNumber(value: unknown): number {
    return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : 0;
}

/** A strict boolean: only the JSON literal true counts. */
export function asBool(value: unknown): boolean {
    return value === true;
}
