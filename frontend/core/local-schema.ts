/**
 * The emulator's own achievement schema (#115).
 *
 * A repack ships `steam_settings\achievements.json` next to its emulator DLL:
 * every achievement name, display name, description and icon, but no progress.
 * Reading it lets the panel show the list without a Steam API key or network,
 * which is exactly when the Steam schema request cannot run. Progress still
 * comes from the emulator store; this module never invents it.
 */
import type { SchemaPayload } from "./api";
import { read_local_schema } from "./backend";
import { debugLog } from "./debug";
import { parseObject } from "./json";

/** One definition as the backend returns it. */
export type LocalSchemaAchievement = {
    name: string;
    displayName: string;
    description: string;
    hidden: boolean;
    icon: string;
    icongray: string;
};

export type LocalSchema = {
    path: string;
    settingsDir: string;
    count: number;
    mtime: number;
    achievements: LocalSchemaAchievement[];
};

/** steam_settings stores icons as images/<hash>.jpg; the hash is the CDN name. */
const ICON_PATH = /^(?:images|achievement_images)[\\/]([0-9a-f]{40})\.(jpg|jpeg|png)$/i;

/**
 * The public Steam CDN URL for a schema icon, or "" when the path is not the
 * known `<folder>/<hash>.<ext>` shape. The same hash works without an API key.
 */
export function localIconUrl(icon: string, appid: number): string {
    const match = (icon || "").trim().match(ICON_PATH);
    if (!match || !Number.isSafeInteger(appid) || appid <= 0) {
        return "";
    }
    return `https://shared.fastly.steamstatic.com/community_assets/images/apps/${appid}/${match[1]}.${match[2].toLowerCase()}`;
}

function asAchievement(value: unknown): LocalSchemaAchievement | null {
    const raw = parseObject(value);
    if (!raw) {
        return null;
    }
    const name = typeof raw.name === "string" ? raw.name.trim() : "";
    if (!name || name.length > 256) {
        return null;
    }
    return {
        name,
        displayName: typeof raw.displayName === "string" ? raw.displayName : name,
        description: typeof raw.description === "string" ? raw.description : "",
        hidden: raw.hidden === true || raw.hidden === 1 || raw.hidden === "1",
        icon: typeof raw.icon === "string" ? raw.icon : "",
        icongray: typeof raw.icongray === "string" ? raw.icongray : "",
    };
}

/** Read one shortcut's local schema; null when the game has none. Never throws. */
export async function fetchLocalSchema(exePath: string): Promise<LocalSchema | null> {
    const path = (exePath || "").trim();
    if (!path) {
        return null;
    }
    try {
        const raw = await Promise.resolve(read_local_schema({ payload: JSON.stringify({ exePath: path }) }));
        const answer = parseObject(raw);
        if (!answer || answer.ok !== true || !Array.isArray(answer.achievements)) {
            return null;
        }
        const achievements = answer.achievements
            .map(asAchievement)
            .filter((item): item is LocalSchemaAchievement => item !== null);
        if (achievements.length === 0) {
            return null;
        }
        return {
            path: typeof answer.path === "string" ? answer.path : "",
            settingsDir: typeof answer.settingsDir === "string" ? answer.settingsDir : "",
            count: typeof answer.count === "number" ? answer.count : achievements.length,
            mtime: typeof answer.mtime === "number" ? answer.mtime : 0,
            achievements,
        };
    } catch (error) {
        debugLog("local schema read failed", String(error));
        return null;
    }
}

/** The local definitions in the same shape buildAchievements already consumes. */
export function localSchemaPayload(schema: LocalSchema, appid: number): SchemaPayload {
    return {
        game: {
            availableGameStats: {
                achievements: schema.achievements.map((achievement) => ({
                    name: achievement.name,
                    displayName: achievement.displayName,
                    description: achievement.description,
                    hidden: achievement.hidden ? 1 : 0,
                    icon: localIconUrl(achievement.icon, appid),
                    icongray: localIconUrl(achievement.icongray, appid),
                })),
            },
        },
    };
}
