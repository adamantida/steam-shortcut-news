import { useEffect, useState } from "react";
import type { Mapping } from "./steam";
import {
    loadConfig,
    loadMapping,
    subscribeConfig,
    subscribeMapping,
    type Config,
} from "./store";

/** Field-by-field equality for two sanitised configs. */
export function configsEqual(left: Config, right: Config): boolean {
    return left.apiKey === right.apiKey
        && left.language === right.language
        && left.autoResolve === right.autoResolve
        && left.showHiddenAchievements === right.showHiddenAchievements
        && left.readEmulatorStores === right.readEmulatorStores
        && left.showUnlockToasts === right.showUnlockToasts
        && left.toastSound === right.toastSound;
}

function sameMapping(left: Mapping | undefined, right: Mapping | undefined): boolean {
    if (!left || !right) {
        return left === right;
    }
    return left.appid === right.appid
        && left.steamAppId === right.steamAppId
        && left.name === right.name
        && left.source === right.source
        && left.confirmed === right.confirmed
        && left.verified === right.verified;
}

/** Key-by-key equality for two sanitised mapping tables. */
export function mappingsEqual(left: Record<string, Mapping>, right: Record<string, Mapping>): boolean {
    const leftKeys = Object.keys(left);
    if (leftKeys.length !== Object.keys(right).length) {
        return false;
    }
    return leftKeys.every(
        (key) => Object.prototype.hasOwnProperty.call(right, key) && sameMapping(left[key], right[key]),
    );
}

/**
 * Value-stable snapshots. The sanitised readers build a fresh object on every call,
 * so identity alone would make every store emit look like a change and re-run the
 * effects keyed on config/mapping. Keep the previous object while the values match.
 * (useSyncExternalStore is not available: Steam's React may be older than 18.)
 */
let configSnapshot: Config | null = null;
let mappingSnapshot: Record<string, Mapping> | null = null;

export function readStableConfig(): Config {
    const next = loadConfig();
    if (configSnapshot && configsEqual(configSnapshot, next)) {
        return configSnapshot;
    }
    configSnapshot = next;
    return next;
}

export function readStableMapping(): Record<string, Mapping> {
    const next = loadMapping();
    if (mappingSnapshot && mappingsEqual(mappingSnapshot, next)) {
        return mappingSnapshot;
    }
    mappingSnapshot = next;
    return next;
}

/** Reactive config: re-renders on saveConfig and on cross-window storage changes. */
export function useConfig(): Config {
    const [config, setConfig] = useState<Config>(() => readStableConfig());

    useEffect(() => {
        const sync = (): void => setConfig((previous) => {
            const next = readStableConfig();
            return configsEqual(previous, next) ? previous : next;
        });
        sync();
        return subscribeConfig(sync);
    }, []);

    return config;
}

/** Reactive shortcut -> Steam AppID mapping. */
export function useMapping(): Record<string, Mapping> {
    const [mapping, setMapping] = useState<Record<string, Mapping>>(() => readStableMapping());

    useEffect(() => {
        const sync = (): void => setMapping((previous) => {
            const next = readStableMapping();
            return mappingsEqual(previous, next) ? previous : next;
        });
        sync();
        return subscribeMapping(sync);
    }, []);

    return mapping;
}
