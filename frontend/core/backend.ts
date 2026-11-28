import { callable } from "@steambrew/client";

export const log_frontend = callable<[{ msg: string }], string>("log_frontend");

export const api_get = callable<[{ url: string }], string>("api_get");

export const cache_clear = callable<[], number>("cache_clear");

export const get_context = callable<[], string>("get_context");
