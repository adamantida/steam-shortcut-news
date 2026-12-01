/**
 * The notification-sound library (#28).
 *
 * The backend owns the files: `%APPDATA%\shcut-news\sounds\*.wav` holds the
 * plugin presets and any WAV the player drops there, and `sound.json` remembers
 * the choice. The frontend only lists, selects and plays — it never uploads or
 * validates bytes, so a new preset is just a file in that folder.
 */
import { sound_get, sound_list, sound_select } from "./backend";

/** The preset every install ships with; "restore default" selects it. */
export const DEFAULT_SOUND_NAME = "default.wav";

/** One WAV in the sounds folder. */
export type SoundEntry = {
    name: string;
    bytes: number;
};

export type SoundListResult = {
    ok: boolean;
    /** Folder the player drops WAVs into. */
    dir: string;
    /** Name of the selected sound; "" when nothing is selected. */
    selected: string;
    sounds: SoundEntry[];
    reason?: string;
};

export type SoundSelectResult = {
    ok: boolean;
    selected: string;
    reason?: string;
};

function asText(value: unknown): string {
    return typeof value === "string" ? value : "";
}

function asNumber(value: unknown): number {
    return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : 0;
}

function parse(value: unknown): Record<string, unknown> | null {
    try {
        const raw = typeof value === "string" ? (JSON.parse(value) as unknown) : value;
        return raw !== null && typeof raw === "object" ? (raw as Record<string, unknown>) : null;
    } catch {
        return null;
    }
}

/**
 * A bare file name from the sounds folder. A list entry with a path separator,
 * a control character or a dot-only name is not a sound the panel can offer, and
 * the backend would reject it anyway.
 */
export function usableSoundName(value: unknown): string {
    const name = typeof value === "string" ? value.trim() : "";
    if (!name || name === "." || name === "..") {
        return "";
    }
    if (/[\\/]/.test(name)) {
        return "";
    }
    if (/[\u0000-\u001f]/.test(name)) {
        return "";
    }
    return name;
}

function emptyList(reason: string): SoundListResult {
    return { ok: false, dir: "", selected: "", sounds: [], reason };
}

/** The sounds folder, what is in it and which one is selected. */
export async function soundList(): Promise<SoundListResult> {
    try {
        const answer = parse(await Promise.resolve(sound_list({ payload: "{}" })));
        if (!answer) {
            return emptyList("invalid-answer");
        }
        if (answer.ok !== true) {
            return emptyList(asText(answer.reason) || "unknown");
        }

        const sounds: SoundEntry[] = [];
        if (Array.isArray(answer.sounds)) {
            for (const item of answer.sounds) {
                if (!item || typeof item !== "object") {
                    continue;
                }
                const raw = item as Record<string, unknown>;
                const name = usableSoundName(raw.name);
                if (!name) {
                    continue;
                }
                sounds.push({ name, bytes: asNumber(raw.bytes) });
            }
        }

        return {
            ok: true,
            dir: asText(answer.dir),
            selected: usableSoundName(answer.selected),
            sounds,
        };
    } catch {
        return emptyList("call-failed");
    }
}

/**
 * Remember one sound as the notification sound. The backend writes sound.json;
 * the overlay and the client toast read the file from the sounds folder, so no
 * game folder is touched and no restart is needed.
 */
export async function selectSound(name: string): Promise<SoundSelectResult> {
    const value = usableSoundName(name);
    if (!value) {
        return { ok: false, selected: "", reason: "invalid-name" };
    }
    try {
        const answer = parse(
            await Promise.resolve(sound_select({ payload: JSON.stringify({ name: value }) })),
        );
        if (!answer) {
            return { ok: false, selected: "", reason: "invalid-answer" };
        }
        if (answer.ok !== true) {
            return { ok: false, selected: "", reason: asText(answer.reason) || "unknown" };
        }
        // The next toast must read the newly selected WAV, not the cached one.
        resetSoundCache();
        return { ok: true, selected: usableSoundName(answer.selected) || value };
    } catch {
        return { ok: false, selected: "", reason: "call-failed" };
    }
}

type SoundDataResult = {
    ok: boolean;
    name: string;
    bytes: number;
    data: string;
    reason?: string;
};

async function soundData(name: string): Promise<SoundDataResult> {
    try {
        const payload = name ? { name } : {};
        const answer = parse(
            await Promise.resolve(sound_get({ payload: JSON.stringify(payload) })),
        );
        if (!answer) {
            return { ok: false, name: "", bytes: 0, data: "", reason: "invalid-answer" };
        }
        if (answer.ok !== true) {
            return {
                ok: false,
                name: "",
                bytes: 0,
                data: "",
                reason: asText(answer.reason) || "unknown",
            };
        }
        return {
            ok: true,
            name: asText(answer.name),
            bytes: asNumber(answer.bytes),
            data: asText(answer.data),
        };
    } catch {
        return { ok: false, name: "", bytes: 0, data: "", reason: "call-failed" };
    }
}

function playUrl(url: string): void {
    try {
        if (typeof Audio === "undefined") {
            return;
        }
        const audio = new Audio(url);
        const played: Promise<void> | undefined = audio.play();
        // Autoplay policies reject without a user gesture; a preview must never throw.
        if (played) {
            void played.catch((): void => undefined);
        }
    } catch {
        // A blocked or broken audio device is not an error worth surfacing.
    }
}

/** Play one sound now: a named preset, or the selected one when name is empty. */
export async function playSound(name?: string): Promise<void> {
    const value = usableSoundName(name);
    try {
        const answer = await soundData(value);
        if (!answer.ok || !answer.data) {
            return;
        }
        playUrl("data:audio/wav;base64," + answer.data);
    } catch {
        // A missing backend or a bad payload stays silent.
    }
}

/** The decoded selected sound; null until one has actually been read. */
let cachedUrl: string | null = null;

/** Forget the in-memory data URL; selectSound() calls this and so can a test. */
export function resetSoundCache(): void {
    cachedUrl = null;
}

/**
 * Play the selected notification sound once. The data URL is cached in memory
 * and invalidated by selectSound(), so a burst of toasts does not pull a base64
 * WAV through the backend bridge for every card.
 */
export async function playNotificationSound(): Promise<void> {
    try {
        if (cachedUrl) {
            playUrl(cachedUrl);
            return;
        }
        const answer = await soundData("");
        if (!answer.ok || !answer.data) {
            return;
        }
        cachedUrl = "data:audio/wav;base64," + answer.data;
        playUrl(cachedUrl);
    } catch {
        // A missing backend or a bad payload stays silent.
    }
}
