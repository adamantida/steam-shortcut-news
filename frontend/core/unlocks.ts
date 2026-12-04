import type { Achievement, EmulatorProgress } from "./steam";

/** One achievement that just became earned, ready for the toast host. */
export type UnlockEvent = {
    /** Shortcut AppID the toast belongs to. */
    appid: number;
    /** Real Steam AppID, used for the store read. */
    steamAppId: number;
    gameName: string;
    achievement: Achievement;
    /** Emulator store the unlock came from (gse, rune, codex, ...). */
    source: string;
    /** True when the in-game overlay is installed and shows this unlock itself. */
    overlay?: boolean;
};

/** One newly detected build, ready for the neutral update toast. */
export type UpdateEvent = {
    /** Shortcut AppID the update belongs to. */
    appid: number;
    /** Real Steam AppID whose SteamDB feed reported the build. */
    steamAppId: number;
    gameName: string;
    /** SteamDB build number that is now available. */
    buildId: string;
};

type UnlockListener = (event: UnlockEvent) => void;
type UpdateListener = (event: UpdateEvent) => void;

const listeners = new Set<UnlockListener>();
const updateListeners = new Set<UpdateListener>();
/** One toast per shortcut + API name per session; the emulator can rewrite the file. */
const announced = new Set<string>();
/** One update toast per shortcut + build per session. */
const announcedUpdates = new Set<string>();

/** Subscribe to newly earned achievements. Returns the unsubscribe function. */
export function subscribeToUnlocks(listener: UnlockListener): () => void {
    listeners.add(listener);
    return (): void => {
        listeners.delete(listener);
    };
}

/**
 * Announce one unlock. Duplicate announcements are dropped and a listener that
 * throws never stops the others.
 */
export function emitUnlock(event: UnlockEvent): void {
    const key = event.appid + ":" + event.achievement.apiname;
    if (announced.has(key)) {
        return;
    }

    // Remember the unlock only once a listener received it, so a host that mounts
    // a moment later can still announce it in this session.
    let delivered = false;
    for (const listener of Array.from(listeners)) {
        delivered = true;
        try {
            listener(event);
        } catch {
            // a broken listener must not break the others
        }
    }
    if (delivered) {
        announced.add(key);
    }
}

/** API names marked as earned in one emulator snapshot. */export function earnedNames(progress: EmulatorProgress | null | undefined): Set<string> {
    const result = new Set<string>();
    const entries = progress?.earned;
    if (!entries) {
        return result;
    }
    for (const [name, entry] of Object.entries(entries)) {
        if (entry && entry.earned === true) {
            result.add(name);
        }
    }
    return result;
}

/**
 * The history baseline for the first snapshot. Recent unlocks (and any entry of
 * a store that did not exist when the watcher started) stay fresh, so the first
 * unlock is not swallowed when the store file is created by that unlock.
 */
export function primeUnlockBaseline(
    earned: EmulatorProgress["earned"] | null | undefined,
    storeWasAbsent: boolean,
    now: number,
    freshWindow: number,
): Set<string> {
    const baseline = new Set<string>();
    if (!earned) {
        return baseline;
    }
    for (const [name, entry] of Object.entries(earned)) {
        const time = entry && typeof entry.time === "number" ? entry.time : 0;
        const recent = time > 0 && time <= now && now - time <= freshWindow;
        const unknownNew = time === 0 && storeWasAbsent;
        if (!recent && !unknownNew) {
            baseline.add(name);
        }
    }
    return baseline;
}

/** Earned names that are not in the previous snapshot, in file order. */
export function newEarnedNames(previous: Set<string>, next: Set<string>): string[] {
    const fresh: string[] = [];
    for (const name of next) {
        if (!previous.has(name)) {
            fresh.push(name);
        }
    }
    return fresh;
}

/**
 * The client toast keeps its sound only when the in-game overlay is not
 * installed: the overlay plays the same file, and two copies at once sound
 * like a bug. The toast itself still appears in the Steam window.
 */
export function shouldPlayClientSound(event: UnlockEvent, enabled: boolean): boolean {
    return enabled && event.overlay !== true;
}

/** Subscribe to newly detected builds. Returns the unsubscribe function. */
export function subscribeToUpdates(listener: UpdateListener): () => void {
    updateListeners.add(listener);
    return (): void => {
        updateListeners.delete(listener);
    };
}

/**
 * Announce one available build. The same build is announced once per session,
 * even when the 30-minute watcher and a manual refresh both find it. Returns
 * false when nothing was listening, so the watcher does not mark an unheard
 * build as announced.
 */
export function emitUpdate(event: UpdateEvent): boolean {
    const key = event.appid + ":" + event.buildId;
    if (announcedUpdates.has(key)) {
        return false;
    }

    let delivered = false;
    for (const listener of Array.from(updateListeners)) {
        delivered = true;
        try {
            listener(event);
        } catch {
            // a broken listener must not break the others
        }
    }
    if (delivered) {
        announcedUpdates.add(key);
    }
    return delivered;
}

/** Test hook: forget every announced build so a suite starts from a clean session. */
export function resetAnnouncedUpdates(): void {
    announcedUpdates.clear();
}

/** Test hook: forget every announced unlock so a suite starts from a clean session. */
export function resetAnnouncedUnlocks(): void {
    announced.clear();
}
