import { callable } from "@steambrew/client";

export const log_frontend = callable<[{ msg: string }], string>("log_frontend");

export const api_get = callable<[{ url: string }], string>("api_get");

export const cache_clear = callable<[], number>("cache_clear");

export const get_context = callable<[], string>("get_context");

/** 0.3.0: local emulator achievement stores for one real store AppID. */
export const read_emulator_achievements = callable<[{ appid: number }], string>("read_emulator_achievements");

/** 0.4.0: cheap file-time stamp so the unlock watcher re-reads a store only when it changed. */
export const emulator_stamp = callable<[{ appid: number }], string>("emulator_stamp");

export type SchemaAchievementInput = {
    name: string;
    displayName: string;
    description: string;
    hidden: string;
};

/**
 * 0.5.0: read-only check of how a shortcut's game talks to its emulator.
 * The bridge spreads object values into positional Lua arguments, so the whole
 * request travels as one JSON string under a single key.
 */
export const emulator_probe = callable<[{ payload: string }], string>("emulator_probe");

/**
 * 0.5.0: create steam_settings/achievements.json next to the game, after consent.
 * The schema travels as a JSON string because the IPC bridge only accepts scalars.
 */
export const emulator_write_schema = callable<[{ payload: string }], string>("emulator_write_schema");

/** 0.5.1: enable the emulator's in-game overlay, after consent. */
export const emulator_overlay = callable<[{ payload: string }], string>("emulator_overlay");
