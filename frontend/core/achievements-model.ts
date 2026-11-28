import type { GlobalPayload, PlayerPayload, SchemaPayload } from "./api";
import type { Achievement } from "./steam";

/** Steam sends `hidden` as 0/1 in the JSON payload but the bundled schema types allow a boolean too. */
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

export function buildAchievements(
    schema: SchemaPayload | null,
    player: PlayerPayload | null,
    global: GlobalPayload | null,
): Achievement[] {
    const definitions = (schema?.game?.availableGameStats?.achievements ?? []).filter(
        (definition) => typeof definition.name === "string" && definition.name.length > 0,
    );

    if (definitions.length === 0) {
        return [];
    }

    const stats = player?.playerstats;
    const progress = new Map<string, { unlocked: boolean; unlockTime?: number }>();
    // `success: false` means Steam refused the request (private profile, not owned); the
    // payload then has no usable rows, so every achievement stays locked.
    if (stats?.success !== false) {
        for (const entry of stats?.achievements ?? []) {
            progress.set(entry.apiname, { unlocked: entry.achieved === 1, unlockTime: entry.unlocktime });
        }
    }

    const percentages = new Map<string, number>();
    for (const entry of global?.achievementpercentages?.achievements ?? []) {
        const percent = toPercent(entry.percent);
        if (percent !== undefined) {
            percentages.set(entry.name, percent);
        }
    }

    return definitions.map((definition) => {
        const entry = progress.get(definition.name);
        const unlocked = entry?.unlocked === true;
        const achievement: Achievement = {
            apiname: definition.name,
            displayName: definition.displayName || definition.name,
            description: definition.description || "",
            icon: definition.icon || "",
            icongray: definition.icongray || "",
            hidden: toHidden(definition.hidden),
            unlocked,
        };

        if (unlocked && entry?.unlockTime) {
            achievement.unlockTime = entry.unlockTime;
        }

        const percent = percentages.get(definition.name);
        if (percent !== undefined) {
            achievement.globalPercent = percent;
        }

        return achievement;
    });
}
