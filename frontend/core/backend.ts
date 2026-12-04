import { callable } from "@steambrew/client";

/**
 * Every callable is bounded (#57): a backend that never answers must not hang the
 * UI. The default matches the rest of the frontend; the two overrides below are
 * documented where they are used, and a call site may pass its own bound instead.
 */
export const CALL_TIMEOUT_MS = 15_000;
/** api.ts already gives the three network callables 20 s, so this guard stays behind it. */
const CALL_NETWORK_TIMEOUT_MS = 25_000;
/** Writes copy DLLs and icon files; a timeout must never make a caller retry the write. */
const CALL_WRITE_TIMEOUT_MS = 60_000;

/** A callable that did not answer within its bound. Never retried automatically. */
export class CallTimeout extends Error {
    constructor(label: string, timeoutMs: number) {
        super(label + " did not answer within " + String(Math.round(timeoutMs / 1000)) + " seconds");
        this.name = "CallTimeout";
    }
}

/** A binding plus an optional trailing per-call timeout override. */
type CallBinding<Params extends unknown[], Result> = (...params: [...Params, number?]) => Promise<Result>;

function withTimeout<Result>(promise: Promise<Result>, timeoutMs: number, label: string): Promise<Result> {
    return new Promise<Result>((resolve, reject) => {
        const timer = setTimeout(() => reject(new CallTimeout(label, timeoutMs)), timeoutMs);
        promise.then(
            (value) => {
                clearTimeout(timer);
                resolve(value);
            },
            (error: unknown) => {
                clearTimeout(timer);
                reject(error);
            },
        );
    });
}

/**
 * Wrap one callable in the shared timeout. The trailing number is a per-call
 * override for a caller that knows better (api.ts and the suites); production
 * call sites pass only the binding's own arguments.
 */
function bounded<Params extends unknown[], Result>(
    label: string,
    route: (...params: Params) => Promise<Result>,
    defaultTimeoutMs: number = CALL_TIMEOUT_MS,
): CallBinding<Params, Result> {
    return (...params: [...Params, number?]): Promise<Result> => {
        const args = params as unknown[];
        const last = args[args.length - 1];
        const override = typeof last === "number" ? (args.pop() as number) : undefined;
        const timeoutMs = override !== undefined && Number.isFinite(override) && override > 0
            ? override
            : defaultTimeoutMs;
        let task: Promise<Result>;
        try {
            task = Promise.resolve(route(...(args as unknown as Params)));
        } catch (error) {
            task = Promise.reject(error);
        }
        return withTimeout(task, timeoutMs, label);
    };
}

export const log_frontend = bounded("log_frontend", callable<[{ msg: string }], string>("log_frontend"));
export const api_get = bounded("api_get", callable<[{ url: string }], string>("api_get"), CALL_NETWORK_TIMEOUT_MS);
export const cache_clear = bounded("cache_clear", callable<[], string>("cache_clear"));
export const get_context = bounded("get_context", callable<[], string>("get_context"));
export const read_emulator_achievements = bounded(
    "read_emulator_achievements",
    callable<[{ appid: number }], string>("read_emulator_achievements"),
    CALL_NETWORK_TIMEOUT_MS,
);
export const emulator_stamp = bounded(
    "emulator_stamp",
    callable<[{ appid: number }], string>("emulator_stamp"),
    CALL_NETWORK_TIMEOUT_MS,
);

export type SchemaAchievementInput = {
    name: string;
    displayName: string;
    description: string;
    hidden: string;
};

export const emulator_probe = bounded(
    "emulator_probe",
    callable<[{ payload: string }], string>("emulator_probe"),
);
export const emulator_write_schema = bounded(
    "emulator_write_schema",
    callable<[{ payload: string }], string>("emulator_write_schema"),
    CALL_WRITE_TIMEOUT_MS,
);
/** 0.9.23: the emulator's own steam_settings\achievements.json, read-only. */
export const read_local_schema = bounded(
    "read_local_schema",
    callable<[{ payload: string }], string>("read_local_schema"),
    CALL_NETWORK_TIMEOUT_MS,
);

/** 0.7.0: install, remove, check and test the Rust in-process overlay. */
export const overlay_status = bounded(
    "overlay_status",
    callable<[{ payload: string }], string>("overlay_status"),
);
export const overlay_install = bounded(
    "overlay_install",
    callable<[{ payload: string }], string>("overlay_install"),
    CALL_WRITE_TIMEOUT_MS,
);
export const overlay_remove = bounded(
    "overlay_remove",
    callable<[{ payload: string }], string>("overlay_remove"),
    CALL_WRITE_TIMEOUT_MS,
);
export const overlay_test = bounded(
    "overlay_test",
    callable<[{ payload: string }], string>("overlay_test"),
);
export const overlay_icons = bounded(
    "overlay_icons",
    callable<[{ payload: string }], string>("overlay_icons"),
    CALL_WRITE_TIMEOUT_MS,
);
/** 0.9.28: download the manifest icons from the Steam/plugin process. */
export const overlay_prefetch_icons = bounded(
    "overlay_prefetch_icons",
    callable<[{ payload: string }], string>("overlay_prefetch_icons"),
    CALL_WRITE_TIMEOUT_MS,
);
export const overlay_migrate_saves = bounded(
    "overlay_migrate_saves",
    callable<[{ payload: string }], string>("overlay_migrate_saves"),
    CALL_WRITE_TIMEOUT_MS,
);
export const overlay_migrate_achievements = bounded(
    "overlay_migrate_achievements",
    callable<[{ payload: string }], string>("overlay_migrate_achievements"),
    CALL_WRITE_TIMEOUT_MS,
);
export const overlay_refresh = bounded(
    "overlay_refresh",
    callable<[{ payload: string }], string>("overlay_refresh"),
    CALL_WRITE_TIMEOUT_MS,
);

/** 0.9.2: the sound library (%APPDATA%\shcut-news\sounds), shared by the client toast and the overlay. */
export const sound_list = bounded("sound_list", callable<[{ payload: string }], string>("sound_list"));
export const sound_select = bounded(
    "sound_select",
    callable<[{ payload: string }], string>("sound_select"),
    CALL_WRITE_TIMEOUT_MS,
);
export const sound_get = bounded("sound_get", callable<[{ payload: string }], string>("sound_get"));

/** 0.9.1: the per-shortcut version record the Updates tab keeps. */
export const version_get = bounded("version_get", callable<[{ payload: string }], string>("version_get"));
export const version_set = bounded(
    "version_set",
    callable<[{ payload: string }], string>("version_set"),
    CALL_WRITE_TIMEOUT_MS,
);
export const version_list = bounded("version_list", callable<[{ payload: string }], string>("version_list"));

/** 0.9.0: the plugin's own data root (%APPDATA%\shcut-news) and its install registry. */
export const data_status = bounded("data_status", callable<[{ payload: string }], string>("data_status"));
export const data_clear = bounded(
    "data_clear",
    callable<[{ payload: string }], string>("data_clear"),
    CALL_WRITE_TIMEOUT_MS,
);
export const data_restore = bounded(
    "data_restore",
    callable<[{ payload: string }], string>("data_restore"),
    CALL_WRITE_TIMEOUT_MS,
);
