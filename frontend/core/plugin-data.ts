/**
 * The plugin's own data root (#27).
 *
 * Since 0.9.0 the overlay and the watcher keep their copies of achievement
 * progress in %APPDATA%\shcut-news instead of inside a game folder, so the data
 * survives a reinstall and one game's copy cannot be mistaken for another's.
 * These wrappers normalise the backend answers; the panel never parses JSON.
 */
import { data_clear, data_restore, data_status } from "./backend";

/** One game folder the plugin has copies for. */
export type PluginDataGame = {
    appid: number;
    name: string;
    bytes: number;
    updated: number;
    entries: number;
};

export type PluginDataStatus = {
    root: string;
    games: PluginDataGame[];
    /** Total size of the copies in bytes. */
    total: number;
};

export type PluginDataClearResult = {
    ok: boolean;
    removed: number;
    bytes: number;
    reason?: string;
};

export type PluginDataRestoreResult = {
    ok: boolean;
    entries: number;
    path: string;
    backup: string;
    reason: string;
};

function parse(value: unknown): Record<string, unknown> | null {
    try {
        const raw = typeof value === "string" ? (JSON.parse(value) as unknown) : value;
        return raw !== null && typeof raw === "object" ? (raw as Record<string, unknown>) : null;
    } catch {
        return null;
    }
}

function asNumber(value: unknown): number {
    return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : 0;
}

function asText(value: unknown): string {
    return typeof value === "string" ? value : "";
}

function asGame(value: unknown): PluginDataGame | null {
    if (!value || typeof value !== "object") {
        return null;
    }
    const raw = value as Record<string, unknown>;
    const appid = typeof raw.appid === "number" && Number.isSafeInteger(raw.appid) && raw.appid > 0 ? raw.appid : 0;
    if (appid === 0) {
        return null;
    }
    return {
        appid,
        name: asText(raw.name),
        bytes: asNumber(raw.bytes),
        updated: asNumber(raw.updated),
        entries: asNumber(raw.entries),
    };
}

/** The plugin data root and one row per game folder; null when the backend cannot answer. */
export async function pluginDataStatus(): Promise<PluginDataStatus | null> {
    try {
        const answer = parse(await Promise.resolve(data_status({ payload: "{}" })));
        if (!answer || answer.ok !== true) {
            return null;
        }
        const games = Array.isArray(answer.games)
            ? answer.games.map(asGame).filter((game): game is PluginDataGame => game !== null)
            : [];
        const total = asNumber(answer.total) || games.reduce((sum, game) => sum + game.bytes, 0);
        return { root: asText(answer.root), games, total };
    } catch {
        return null;
    }
}

/** Delete the plugin's copies: everything, or one shortcut's folder when appid is given. */
export async function clearPluginData(appid?: number): Promise<PluginDataClearResult> {
    try {
        const payload = typeof appid === "number" && appid > 0 ? { appid } : {};
        const answer = parse(await Promise.resolve(data_clear({ payload: JSON.stringify(payload) })));
        if (!answer) {
            return { ok: false, removed: 0, bytes: 0, reason: "invalid-answer" };
        }
        return {
            ok: answer.ok === true,
            removed: asNumber(answer.removed),
            bytes: asNumber(answer.bytes),
            reason: asText(answer.reason) || undefined,
        };
    } catch {
        return { ok: false, removed: 0, bytes: 0, reason: "call-failed" };
    }
}

/**
 * Write the plugin's copy back into the Goldberg achievement store.
 * The backend backs the old file up; a game that does not run through
 * Goldberg answers "not-goldberg" instead of writing anything.
 */
export async function restoreToGoldberg(
    appid: number,
    steamAppId?: number | null,
): Promise<PluginDataRestoreResult> {
    const payload: Record<string, unknown> = { appid };
    if (typeof steamAppId === "number" && steamAppId > 0 && steamAppId !== appid) {
        payload.steamAppId = steamAppId;
    }
    try {
        const answer = parse(await Promise.resolve(data_restore({ payload: JSON.stringify(payload) })));
        if (!answer) {
            return { ok: false, entries: 0, path: "", backup: "", reason: "invalid-answer" };
        }
        return {
            ok: answer.ok === true,
            entries: asNumber(answer.entries),
            path: asText(answer.path),
            backup: asText(answer.backup),
            reason: asText(answer.reason),
        };
    } catch {
        return { ok: false, entries: 0, path: "", backup: "", reason: "call-failed" };
    }
}
