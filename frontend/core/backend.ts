import { callable } from "@steambrew/client";

export const log_frontend = callable<[{ msg: string }], string>("log_frontend");

export const api_get = callable<[{ url: string }], string>("api_get");

export const cache_clear = callable<[], number>("cache_clear");

export const get_context = callable<[], string>("get_context");

/** 0.3.0: local emulator achievement stores for one real store AppID. */
export const read_emulator_achievements = callable<[{ appid: number }], string>("read_emulator_achievements");

/** 0.4.0: cheap file-time stamp so the unlock watcher re-reads a store only when it changed. */
export const emulator_stamp = callable<[{ appid: number }], string>("emulator_stamp");
