import type { Achievement } from "./steam";

/** One achievement row as the GSE/Goldberg achievements.json expects it. */
export type SchemaAchievement = {
    name: string;
    displayName: string;
    description: string;
    /** "1" for a hidden achievement, "0" otherwise. */
    hidden: string;
};

/** Steam schema in the shape the emulator reads from steam_settings/achievements.json. */
export function schemaFromAchievements(achievements: Achievement[]): SchemaAchievement[] {
    return achievements.map((achievement) => ({
        name: achievement.apiname,
        displayName: achievement.displayName || achievement.apiname,
        description: achievement.description || "",
        hidden: achievement.hidden ? "1" : "0",
    }));
}

/* ------------------------------------------------------------------ */
/* Per-shortcut decisions                                              */
/* ------------------------------------------------------------------ */

export const EMULATOR_FIXES_KEY = "steam-shortcut-news.emulator-fixes";
/** Fired after a decision changes so the open panel can re-probe without a reload. */
export const EMULATOR_FIXES_EVENT = "steam-shortcut-news.emulator-fixes-changed";

/** done = we wrote the schema; declined = the user said no and should not be nagged. */
export type EmulatorFixDecision = "done" | "declined";

function readRaw(): Record<string, unknown> {
    try {
        const text = localStorage.getItem(EMULATOR_FIXES_KEY);
        const parsed: unknown = text ? JSON.parse(text) : null;
        return parsed && typeof parsed === "object" && !Array.isArray(parsed)
            ? (parsed as Record<string, unknown>)
            : {};
    } catch {
        return {};
    }
}

/** Sanitised decisions, keyed by shortcut AppID. */
export function loadEmulatorFixes(): Record<string, EmulatorFixDecision> {
    const result: Record<string, EmulatorFixDecision> = {};
    for (const [key, value] of Object.entries(readRaw())) {
        if (!/^[1-9]\d*$/.test(key)) {
            continue;
        }
        if (value === "done" || value === "declined") {
            result[key] = value;
        }
    }
    return result;
}

export function getEmulatorFixDecision(appid: number): EmulatorFixDecision | null {
    return loadEmulatorFixes()[String(appid)] ?? null;
}

export function rememberEmulatorFix(appid: number, decision: EmulatorFixDecision): void {
    try {
        const all = loadEmulatorFixes();
        all[String(appid)] = decision;
        localStorage.setItem(EMULATOR_FIXES_KEY, JSON.stringify(all));
        if (typeof window !== "undefined") {
            window.dispatchEvent(new Event(EMULATOR_FIXES_EVENT));
        }
    } catch {
        // storage is optional
    }
}

export function clearEmulatorFixes(): void {
    try {
        localStorage.removeItem(EMULATOR_FIXES_KEY);
        if (typeof window !== "undefined") {
            window.dispatchEvent(new Event(EMULATOR_FIXES_EVENT));
        }
    } catch {
        // storage is optional
    }
}
