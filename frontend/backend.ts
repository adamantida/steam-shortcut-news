import { callable } from "@steambrew/client";

export const log_frontend = callable<[{ msg: string }], string>("log_frontend");
