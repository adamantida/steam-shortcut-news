import type { GlobalPayload, PlayerPayload, SchemaPayload } from "./api";
import { normalizeAchievementIcon, type Achievement, type EmulatorProgress, type ProgressSource } from "./steam";

/** Steam sends hidden as 0/1 in the JSON payload, but the schema types also allow a boolean. */
function toHidden(value: number | boolean | undefined): boolean {
    return value === true || value === 1;
}

function toPercent(value: string | undefined): number | undefined {
    if (!value) {
        return undefined;
    }
    const percent = Number.parseFloat(value);
    return Number.isFinite(percent) ? percent : undefined;
}

type ProgressRow = {
    unlocked: boolean;
    unlockTime?: number;
};

type Definition = {
    name: string;
    hidden?: number | boolean;
    displayName?: string;
    description?: string;
    icon?: string;
    icongray?: string;
};

/**
 * Steam progress is usable only when the payload proves it: success=true, or real rows.
 * success=false means private profile / not owned, so every row would be a fake zero.
 */
function steamProgress(player: PlayerPayload | null): Map<string, ProgressRow> | null {
    const stats = player?.playerstats;
    if (!stats || stats.success === false) {
        return null;
    }

    const rows = Array.isArray(stats.achievements) ? stats.achievements : [];
    if (stats.success !== true && rows.length === 0) {
        return null;
    }

    const progress = new Map<string, ProgressRow>();
    for (const row of rows) {
        if (!row || typeof row.apiname !== "string" || row.apiname.length === 0) {
            continue;
        }
        progress.set(row.apiname, {
            unlocked: row.achieved === 1,
            unlockTime: typeof row.unlocktime === "number" ? row.unlocktime : undefined,
        });
    }
    return progress;
}

/**
 * Local emulator progress counts only when the store actually holds entries for this
 * game's achievement names. Otherwise a store for another title would fake a 0/N bar.
 */
function emulatorProgress(
    emulator: EmulatorProgress | null | undefined,
    definitions: Definition[],
): Map<string, ProgressRow> | null {
    if (!emulator || emulator.entries <= 0) {
        return null;
    }

    const earned = emulator.earned ?? {};
    const progress = new Map<string, ProgressRow>();
    let matched = 0;

    for (const definition of definitions) {
        const entry = earned[definition.name];
        if (!entry) {
            continue;
        }
        matched += 1;
        progress.set(definition.name, {
            unlocked: entry.earned === true,
            unlockTime: entry.time > 0 ? entry.time : undefined,
        });
    }

    return matched > 0 ? progress : null;
}

/**
 * Merge schema, Steam player progress, worldwide rarity and (optionally) local
 * emulator progress. The progress matrix from docs/CONTRACTS-0.2.0.md is implemented here:
 * Steam wins whenever it succeeded, the emulator only covers real local data,
 * and neither source ever invents a "0 of N" bar. When neither source proved
 * progress, progressSource is null and every achievement's unlocked is null.
 */
export function buildAchievements(
    schema: SchemaPayload | null,
    player: PlayerPayload | null,
    global: GlobalPayload | null,
    emulator?: EmulatorProgress | null,
): { achievements: Achievement[]; progressSource: ProgressSource | null } {
    const definitions: Definition[] = (
        schema?.game?.availableGameStats?.achievements ?? []
    ).filter((definition) => typeof definition.name === "string" && definition.name.length > 0);

    if (definitions.length === 0) {
        return { achievements: [], progressSource: null };
    }

    const steam = steamProgress(player);
    const local = steam ? null : emulatorProgress(emulator, definitions);
    const progress = steam ?? local;
    // #27: the plugin's own copy is a separate source, not the emulator store.
    const fromCopy = emulator?.source === "plugin" || emulator?.cached === true;
    const progressSource: ProgressSource | null = steam
        ? "steam"
        : local
          ? (fromCopy ? "plugin" : "emulator")
          : null;

    const percentages = new Map<string, number>();
    for (const entry of global?.achievementpercentages?.achievements ?? []) {
        const percent = toPercent(entry.percent);
        if (percent !== undefined) {
            percentages.set(entry.name, percent);
        }
    }

    const achievements = definitions.map((definition) => {
        const row = progress?.get(definition.name);
        // Tri-state (#56): without a proven source, "not earned" and "locked" differ.
        const unlocked: boolean | null = progress ? row?.unlocked === true : null;

        const achievement: Achievement = {
            apiname: definition.name,
            displayName: definition.displayName || definition.name,
            description: definition.description || "",
            icon: normalizeAchievementIcon(definition.icon || ""),
            icongray: normalizeAchievementIcon(definition.icongray || ""),
            hidden: toHidden(definition.hidden),
            unlocked,
        };

        if (unlocked === true && row?.unlockTime) {
            achievement.unlockTime = row.unlockTime;
        }

        const percent = percentages.get(definition.name);
        if (percent !== undefined) {
            achievement.globalPercent = percent;
        }

        return achievement;
    });

    return { achievements, progressSource };
}
