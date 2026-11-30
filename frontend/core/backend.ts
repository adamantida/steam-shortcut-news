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
