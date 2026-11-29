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
};

type UnlockListener = (event: UnlockEvent) => void;

const listeners = new Set<UnlockListener>();
/** One toast per shortcut + API name per session; the emulator can rewrite the file. */
const announced = new Set<string>();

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

/** API names marked as earned in one emulator snapshot. */
export function earnedNames(progress: EmulatorProgress | null | undefined): Set<string> {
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

/** Forget every announced unlock (used by tests and the reset action). */
export function resetAnnouncedUnlocks(): void {
    announced.clear();
}
