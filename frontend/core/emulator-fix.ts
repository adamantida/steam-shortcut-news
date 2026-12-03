import { emulator_probe, emulator_write_schema } from "./backend";
import { debugLog } from "./debug";
import { schemaFromAchievements, type SchemaAchievement } from "./emulator-schema";
import { asBool, asText } from "./json";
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
    /** True when the folder or a local store proves an emulator setup owns this game. */
    evidence?: boolean;
    suggested?: boolean;
    /** What the DLL's folder says: rune, codex, settings (GSE/Goldberg) or "". */
    emulatorType?: string;
    /** Store the progress came from, and how many entries it had. */
    storeKind?: string;
    storeEntries?: number;
    /**
     * What a RUNE/CODEX store declares in its `[SteamAchievements] Count`.
     * 0 means the emulator knows no achievement list and will never record one.
     */
    declaredCount?: number;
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

function normalizeStores(value: unknown): EmulatorStorePath[] {
    if (!Array.isArray(value)) {
        return [];
    }
    return value
        .map((entry) => {
            const raw = entry && typeof entry === "object" ? (entry as Record<string, unknown>) : {};
            const mtime = typeof raw.mtime === "number" && Number.isFinite(raw.mtime) ? raw.mtime : 0;
            return {
                key: asText(raw.key),
                path: asText(raw.path),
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
        reason: asText(raw.reason),
        exePath: asText(raw.exePath),
        exeDir: asText(raw.exeDir),
        emulator: asText(raw.emulator),
        dllPath: asText(raw.dllPath),
        dllExists: asBool(raw.dllExists),
        steamSettings: asText(raw.steamSettings),
        steamSettingsExists: asBool(raw.steamSettingsExists),
        schemaPath: asText(raw.schemaPath),
        schemaExists: asBool(raw.schemaExists),
        schemaCount: typeof raw.schemaCount === "number" && Number.isFinite(raw.schemaCount) ? raw.schemaCount : 0,
        steamAppidPath: asText(raw.steamAppidPath),
        appidState: asText(raw.appidState),
        shortcutStores: normalizeStores(raw.shortcutStores),
        realStores: normalizeStores(raw.realStores),
        evidence: raw.evidence === true,
        emulatorType: asText(raw.emulatorType),
        storeKind: asText(raw.storeKind),
        storeEntries: typeof raw.storeEntries === "number" && Number.isFinite(raw.storeEntries)
            ? raw.storeEntries
            : 0,
        declaredCount: typeof raw.declaredCount === "number" && Number.isFinite(raw.declaredCount)
            ? raw.declaredCount
            : undefined,
        suggested: asBool(raw.suggested),
        detail: asText(raw.detail),
    };
}

/** The honest service line a probe supports; "" when there is nothing to say. */
export type EmulatorHint = "rune-empty" | "rune-managed" | "no-emulator" | "store-empty" | "";

/**
 * Which service line fits this probe. A RUNE/CODEX store that declares
 * `Count=0` is not "nothing unlocked yet": the emulator found no achievement
 * list and will never record one, so the panel must suggest a different crack.
 */
export function emulatorHint(probe: EmulatorProbe | null): EmulatorHint {
    if (!probe || !probe.ok) {
        return "";
    }
    if ((probe.storeEntries ?? 0) > 0) {
        return "";
    }
    const kind = (probe.emulatorType || "").toLowerCase();
    if (kind === "rune" || kind === "codex") {
        return probe.declaredCount === 0 ? "rune-empty" : "rune-managed";
    }
    if (!probe.dllExists || kind === "gog") {
        return "no-emulator";
    }
    return "store-empty";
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
            reason: asText(value.reason),
            path: asText(value.path),
            count: typeof value.count === "number" && Number.isFinite(value.count) ? value.count : schema.length,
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
