import { useEffect, useRef } from "react";
import { fetchEmulatorProgress, fetchEmulatorStamps } from "./api";
import type { AchievementView } from "./resolve";
import type { Achievement } from "./steam";
import { earnedNames, emitUnlock, newEarnedNames, primeUnlockBaseline } from "./unlocks";

/** The emulator files change only when a game writes them; a minute is plenty. */
const POLL_INTERVAL_MS = 60_000;
/** A file that suddenly lists a whole library is an import, not a live unlock. */
const MAX_TOASTS_PER_TICK = 5;
/** Unlocks older than this are history, even if the file was not watched yet. */
const FRESH_WINDOW_SECONDS = 15 * 60;

export type UnlockWatcherOptions = {
    appid: number | null;
    steamAppId: number | null;
    /** The shortcut AppID; emulators launched through Steam key their files by it. */
    shortcutAppId: number | null;
    gameName: string;
    view: AchievementView | null;
    /** Off when the user disabled emulator reads or unlock toasts. */
    enabled: boolean;
    /** Reload the achievement view after a toast so the panel catches up. */
    onRefresh: () => void;
    /** True when the in-game overlay is installed: it shows the toast and plays the sound. */
    overlayInstalled?: boolean;
};

/**
 * Polls the local emulator stamp while a shortcut page is open and turns newly
 * earned achievements into toast events. It never writes to the store files and
 * it never reports an error: a missing API key, mapping or backend is normal.
 */
export function useUnlockWatcher(options: UnlockWatcherOptions): void {
    const { appid, steamAppId, shortcutAppId, view, enabled } = options;

    const viewRef = useRef(view);
    viewRef.current = view;
    const gameNameRef = useRef(options.gameName);
    gameNameRef.current = options.gameName;
    const onRefreshRef = useRef(options.onRefresh);
    onRefreshRef.current = options.onRefresh;
    // The overlay state resolves after the watcher starts; a ref keeps the
    // event honest without restarting the poll when it arrives.
    const overlayRef = useRef(options.overlayInstalled === true);
    overlayRef.current = options.overlayInstalled === true;

    /** Null until the first snapshot; an empty set is a legitimate baseline. */
    const baselineRef = useRef<Set<string> | null>(null);
    const stampRef = useRef<string>("");
    // True when the first poll found no store at all: the file is created by
    // the first unlock, so that read is news, not history.
    const startedEmptyRef = useRef<boolean | null>(null);

    // A different shortcut must not diff its store against the previous game.
    useEffect(() => {
        baselineRef.current = null;
        stampRef.current = "";
        startedEmptyRef.current = null;
    }, [appid, steamAppId, shortcutAppId]);

    useEffect(() => {
        if (!enabled || appid === null || steamAppId === null) {
            return (): void => undefined;
        }

        let cancelled = false;
        let running = false;

        const tick = async (): Promise<void> => {
            if (cancelled || running) {
                return;
            }
            running = true;
            try {
                const stamp = await fetchEmulatorStamps(steamAppId, shortcutAppId);
                if (cancelled) {
                    return;
                }
                if (stamp.mtime <= 0) {
                    if (startedEmptyRef.current === null) {
                        startedEmptyRef.current = true;
                    }
                    return;
                }
                if (startedEmptyRef.current === null) {
                    startedEmptyRef.current = false;
                }
                if (stamp.key === stampRef.current) {
                    return;
                }
                const result = await fetchEmulatorProgress(steamAppId, shortcutAppId);
                if (cancelled || result.error || !result.data || result.data.entries <= 0) {
                    return;
                }

                const current = viewRef.current;
                if (!current || current.achievements.length === 0) {
                    // Leave the stamp and the baseline alone: the next tick retries
                    // instead of swallowing an unlock that landed while the list loaded.
                    return;
                }

                stampRef.current = stamp.key;
                const progress = result.data;
                const earned = earnedNames(progress);
                const now = Math.floor(Date.now() / 1000);
                // The first snapshot is history only for entries that are not
                // recent; a store created while we were watching is news.
                const previous = baselineRef.current
                    ?? primeUnlockBaseline(progress.earned, startedEmptyRef.current === true, now, FRESH_WINDOW_SECONDS);
                baselineRef.current = earned;

                const byName = new Map<string, Achievement>();
                for (const achievement of current.achievements) {
                    byName.set(achievement.apiname, achievement);
                }

                const fresh = newEarnedNames(previous, earned).filter((name) => {
                    const entry = progress.earned[name];
                    if (!entry || entry.time <= 0) {
                        return true;
                    }
                    return now - entry.time <= FRESH_WINDOW_SECONDS;
                });

                if (fresh.length === 0) {
                    return;
                }

                if (fresh.length > MAX_TOASTS_PER_TICK) {
                    onRefreshRef.current();
                    return;
                }

                let emitted = false;
                for (const name of fresh) {
                    const achievement = byName.get(name);
                    if (!achievement) {
                        continue;
                    }
                    emitUnlock({
                        appid,
                        steamAppId,
                        gameName: gameNameRef.current,
                        achievement: { ...achievement, unlocked: true },
                        source: progress.source,
                        overlay: overlayRef.current,
                    });
                    emitted = true;
                }

                if (emitted && !cancelled) {
                    onRefreshRef.current();
                }
            } catch {
                // Polling is best effort; a missing file or callable is not an error.
            } finally {
                running = false;
            }
        };

        // Seed the baseline immediately so the first interval only reports changes.
        void tick();
        const timer = setInterval(() => {
            void tick();
        }, POLL_INTERVAL_MS);

        return (): void => {
            cancelled = true;
            clearInterval(timer);
        };
    }, [appid, steamAppId, shortcutAppId, enabled]);
}
