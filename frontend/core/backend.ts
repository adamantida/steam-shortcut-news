import { callable } from "@steambrew/client";

export const log_frontend = callable<[{ msg: string }], string>("log_frontend");
export const api_get = callable<[{ url: string }], string>("api_get");
export const cache_clear = callable<[], number>("cache_clear");
export const get_context = callable<[], string>("get_context");
export const read_emulator_achievements = callable<[{ appid: number }], string>("read_emulator_achievements");
export const emulator_stamp = callable<[{ appid: number }], string>("emulator_stamp");

export type SchemaAchievementInput = {
    name: string;
    displayName: string;
    description: string;
    hidden: string;
};

export const emulator_probe = callable<[{ payload: string }], string>("emulator_probe");
export const emulator_write_schema = callable<[{ payload: string }], string>("emulator_write_schema");

/** 0.7.0: install, remove, check and test the Rust in-process overlay. */
export const overlay_status = callable<[{ payload: string }], string>("overlay_status");
export const overlay_install = callable<[{ payload: string }], string>("overlay_install");
export const overlay_remove = callable<[{ payload: string }], string>("overlay_remove");
export const overlay_test = callable<[{ payload: string }], string>("overlay_test");
export const overlay_icons = callable<[{ payload: string }], string>("overlay_icons");
export const overlay_migrate_saves = callable<[{ payload: string }], string>("overlay_migrate_saves");
export const overlay_migrate_achievements = callable<[{ payload: string }], string>("overlay_migrate_achievements");
export const overlay_refresh = callable<[{ payload: string }], string>("overlay_refresh");

/** 0.9.0: the custom notification sound, shared by the client toast and the overlay. */
export const sound_status = callable<[{ payload: string }], string>("sound_status");
export const sound_set = callable<[{ payload: string }], string>("sound_set");
export const sound_reset = callable<[{ payload: string }], string>("sound_reset");
export const sound_get = callable<[{ payload: string }], string>("sound_get");

/** 0.9.1: the per-shortcut version record the Updates tab keeps. */
export const version_get = callable<[{ payload: string }], string>("version_get");
export const version_set = callable<[{ payload: string }], string>("version_set");
export const version_list = callable<[{ payload: string }], string>("version_list");

/** 0.9.0: the plugin's own data root (%APPDATA%\shcut-news) and its install registry. */
export const data_status = callable<[{ payload: string }], string>("data_status");
export const data_clear = callable<[{ payload: string }], string>("data_clear");
export const data_restore = callable<[{ payload: string }], string>("data_restore");
