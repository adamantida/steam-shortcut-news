import { useEffect, useState } from "react";
import type { Mapping } from "./steam";
import {
    loadConfig,
    loadMapping,
    subscribeConfig,
    subscribeMapping,
    type Config,
} from "./store";

/** Reactive config: re-renders on saveConfig and on cross-window storage changes. */
export function useConfig(): Config {
    const [config, setConfig] = useState<Config>(() => loadConfig());

    useEffect(() => {
        const sync = (): void => setConfig(loadConfig());
        sync();
        return subscribeConfig(sync);
    }, []);

    return config;
}

/** Reactive shortcut -> Steam AppID mapping. */
export function useMapping(): Record<string, Mapping> {
    const [mapping, setMapping] = useState<Record<string, Mapping>>(() => loadMapping());

    useEffect(() => {
        const sync = (): void => setMapping(loadMapping());
        sync();
        return subscribeMapping(sync);
    }, []);

    return mapping;
}
