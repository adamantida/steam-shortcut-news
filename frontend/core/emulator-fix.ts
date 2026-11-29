import { emulator_overlay, emulator_probe, emulator_write_schema } from "./backend";
import { debugLog } from "./debug";
import { schemaFromAchievements, type SchemaAchievement } from "./emulator-schema";
import type { Achievement } from "./steam";

/** One fixed emulator store location for a given AppID. */
export type EmulatorStorePath = {
    key: string;
    path: string;
    exists: boolean;
    /** Wire value is 0 when the file time is unknown (see mtimeKnown). */
    mtime: number;
    /** False when fs.last_write_time could not answer; mtime is then a placeholder. */
    mtimeKnown: boolean;
};

/** Read-only answer from the backend: what the game folder and stores look like. */
export type EmulatorProbe = {
    ok: boolean;
    reason?: string;
    exePath?: string;
    exeDir?: string;
    emulator?: string;
    dllPath?: string;
    dllExists?: boolean;
    steamSettings?: string;
    steamSettingsExists?: boolean;
    schemaPath?: string;
    schemaExists?: boolean;
    schemaCount?: number;
    steamAppidPath?: string;
    appidState?: string;
    shortcutStores?: EmulatorStorePath[];
    realStores?: EmulatorStorePath[];
    overlayPath?: string;
    overlayEnabled?: boolean;
    /** True when the folder or a local store proves an emulator setup owns this game. */
    evidence?: boolean;
    suggested?: boolean;
    /** Extra diagnostics from the backend when the probe refused the request. */
    detail?: string;
};

export type SchemaWriteResult = {
    ok: boolean;
    wrote?: boolean;
    reason?: string;
    path?: string;
    count?: number;
};

function asString(value: unknown): string {
    return typeof value === "string" ? value : "";
}

function asBool(value: unknown): boolean {
    return value === true;
}

function normalizeStores(value: unknown): EmulatorStorePath[] {
    if (!Array.isArray(value)) {
        return [];
    }
    return value
        .map((entry) => {
            const raw = entry && typeof entry === "object" ? (entry as Record<string, unknown>) : {};
            const mtime = typeof raw.mtime === "number" && Number.isFinite(raw.mtime) ? raw.mtime : 0;
            return {
                key: asString(raw.key),
                path: asString(raw.path),
                exists: raw.exists === true,
                mtime,
                // Older backends omit the flag; mtime > 0 was their only known-time signal.
                mtimeKnown: raw.mtimeKnown === true || (raw.mtimeKnown === undefined && mtime > 0),
            };
        })
        .filter((entry) => entry.key !== "" && entry.path !== "");
}

function normalizeProbe(value: unknown): EmulatorProbe | null {
    if (!value || typeof value !== "object") {
        return null;
    }
    const raw = value as Record<string, unknown>;
    return {
        ok: raw.ok === true,
        reason: asString(raw.reason),
        exePath: asString(raw.exePath),
        exeDir: asString(raw.exeDir),
        emulator: asString(raw.emulator),
        dllPath: asString(raw.dllPath),
        dllExists: asBool(raw.dllExists),
        steamSettings: asString(raw.steamSettings),
        steamSettingsExists: asBool(raw.steamSettingsExists),
        schemaPath: asString(raw.schemaPath),
        schemaExists: asBool(raw.schemaExists),
        schemaCount: typeof raw.schemaCount === "number" && Number.isFinite(raw.schemaCount) ? raw.schemaCount : 0,
        steamAppidPath: asString(raw.steamAppidPath),
        appidState: asString(raw.appidState),
        shortcutStores: normalizeStores(raw.shortcutStores),
        realStores: normalizeStores(raw.realStores),
        overlayPath: asString(raw.overlayPath),
        overlayEnabled: asBool(raw.overlayEnabled),
        evidence: raw.evidence === true,
        suggested: asBool(raw.suggested),
        detail: asString(raw.detail),
    };
}

/** Ask the backend what the game folder and emulator stores look like. Never throws. */
export async function probeEmulatorFix(
    shortcutAppId: number,
    steamAppId: number,
    exePath: string,
): Promise<EmulatorProbe | null> {
    if (!exePath) {
        return null;
    }
    try {
        const raw = await Promise.resolve(
            emulator_probe({ payload: JSON.stringify({ shortcutAppId, steamAppId, exePath }) }),
        );
        const parsed: unknown = typeof raw === "string" ? JSON.parse(raw) : raw;
        return normalizeProbe(parsed);
    } catch (error) {
        debugLog("emulator probe threw", String(error));
        return null;
    }
}

/** Create steam_settings/achievements.json after the user agreed. Never overwrites. */
export async function writeEmulatorSchema(
    exePath: string,
    achievements: Achievement[],
): Promise<SchemaWriteResult> {
    const schema: SchemaAchievement[] = schemaFromAchievements(achievements);
    if (!exePath || schema.length === 0) {
        return { ok: false, reason: "nothing-to-write" };
    }

    try {
        const raw = await Promise.resolve(
            emulator_write_schema({ payload: JSON.stringify({ exePath, achievements: schema }) }),
        );
        const parsed: unknown = typeof raw === "string" ? JSON.parse(raw) : raw;
        if (!parsed || typeof parsed !== "object") {
            return { ok: false, reason: "invalid-answer" };
        }
        const value = parsed as Record<string, unknown>;
        return {
            ok: value.ok === true,
            wrote: value.wrote === true,
            reason: asString(value.reason),
            path: asString(value.path),
            count: typeof value.count === "number" && Number.isFinite(value.count) ? value.count : schema.length,
        };
    } catch {
        return { ok: false, reason: "call-failed" };
    }
}

export type OverlayResult = {
    ok: boolean;
    enabled?: boolean;
    created?: boolean;
    path?: string;
    reason?: string;
};

/** Enable the emulator's in-game overlay. Only configs.overlay.ini is touched. */
export async function enableEmulatorOverlay(exePath: string): Promise<OverlayResult> {
    if (!exePath) {
        return { ok: false, reason: "nothing-to-write" };
    }
    try {
        const raw = await Promise.resolve(
            emulator_overlay({ payload: JSON.stringify({ exePath, enabled: true }) }),
        );
        const parsed: unknown = typeof raw === "string" ? JSON.parse(raw) : raw;
        if (!parsed || typeof parsed !== "object") {
            return { ok: false, reason: "invalid-answer" };
        }
        const value = parsed as Record<string, unknown>;
        return {
            ok: value.ok === true,
            enabled: value.enabled === true,
            created: value.created === true,
            path: asString(value.path),
            reason: asString(value.reason),
        };
    } catch {
        return { ok: false, reason: "call-failed" };
    }
}

export {
    clearEmulatorFixes,
    EMULATOR_FIXES_KEY,
    getEmulatorFixDecision,
    loadEmulatorFixes,
    rememberEmulatorFix,
} from "./emulator-schema";
export type { EmulatorFixDecision } from "./emulator-schema";
