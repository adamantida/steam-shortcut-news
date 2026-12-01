/**
 * The custom achievement-notification sound (#28).
 *
 * The backend owns the bytes: sound_set stores a WAV in the plugin data root and
 * installs it into every game folder the overlay lives in, sound_get hands the
 * effective WAV back so the Steam-client toast can play exactly the same sound.
 *
 * Validation is pure (looksLikeWav / readWavFile) and the backend answers are
 * normalised here, so the settings panel never parses JSON itself.
 */
import { sound_get, sound_reset, sound_set, sound_status } from "./backend";

/** The overlay copies this file into every game folder, so keep it small. */
export const SOUND_MAX_BYTES = 2 * 1024 * 1024;

/** Structural view of a picked file: a real File satisfies it, a test fake does too. */
export type WavFileLike = {
    name: string;
    size: number;
    arrayBuffer: () => Promise<ArrayBuffer>;
};

export type WavReadResult = {
    ok: boolean;
    data?: string;
    name?: string;
    bytes?: number;
    reason?: "too-big" | "not-wav" | "read-failed";
};

/** What the backend knows about the current notification sound. */
export type SoundState = {
    custom: boolean;
    name: string;
    bytes: number;
    installs: number;
    path: string;
};

export type SoundStatusResult = SoundState & { ok: boolean; reason?: string };

export type SoundSetResult = {
    ok: boolean;
    custom: boolean;
    name: string;
    bytes: number;
    installs: number;
    reason?: string;
};

export type SoundResetResult = { ok: boolean; custom: boolean; installs: number; reason?: string };

const BASE64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

/**
 * Base64 for a byte array. Written out because the bundle cannot assume Buffer
 * and btoa is not guaranteed inside the Steam client.
 */
export function bytesToBase64(bytes: Uint8Array): string {
    let out = "";
    let index = 0;
    for (; index + 2 < bytes.length; index += 3) {
        const chunk = (bytes[index] << 16) | (bytes[index + 1] << 8) | bytes[index + 2];
        out += BASE64[(chunk >> 18) & 63]
            + BASE64[(chunk >> 12) & 63]
            + BASE64[(chunk >> 6) & 63]
            + BASE64[chunk & 63];
    }
    const left = bytes.length - index;
    if (left === 1) {
        const chunk = bytes[index] << 16;
        out += BASE64[(chunk >> 18) & 63] + BASE64[(chunk >> 12) & 63] + "==";
    } else if (left === 2) {
        const chunk = (bytes[index] << 16) | (bytes[index + 1] << 8);
        out += BASE64[(chunk >> 18) & 63] + BASE64[(chunk >> 12) & 63] + BASE64[(chunk >> 6) & 63] + "=";
    }
    return out;
}

/** True only for a RIFF container that declares WAVE — the one shape the overlay plays. */
export function looksLikeWav(bytes: Uint8Array): boolean {
    if (!bytes || bytes.length < 12) {
        return false;
    }
    return bytes[0] === 0x52 // R
        && bytes[1] === 0x49 // I
        && bytes[2] === 0x46 // F
        && bytes[3] === 0x46 // F
        && bytes[8] === 0x57 // W
        && bytes[9] === 0x41 // A
        && bytes[10] === 0x56 // V
        && bytes[11] === 0x45; // E
}

function asNumber(value: unknown): number {
    return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : 0;
}

function asText(value: unknown): string {
    return typeof value === "string" ? value : "";
}

function parse(value: unknown): Record<string, unknown> | null {
    try {
        const raw = typeof value === "string" ? (JSON.parse(value) as unknown) : value;
        return raw !== null && typeof raw === "object" ? (raw as Record<string, unknown>) : null;
    } catch {
        return null;
    }
}

/** Read a picked file into base64, rejecting anything the overlay cannot play. */
export async function readWavFile(file: WavFileLike): Promise<WavReadResult> {
    if (!file) {
        return { ok: false, reason: "read-failed" };
    }
    // The declared size is enough to reject a huge pick without reading it.
    if (typeof file.size === "number" && file.size > SOUND_MAX_BYTES) {
        return { ok: false, reason: "too-big" };
    }

    let bytes: Uint8Array;
    try {
        const buffer = await file.arrayBuffer();
        bytes = new Uint8Array(buffer);
    } catch {
        return { ok: false, reason: "read-failed" };
    }
    if (bytes.length > SOUND_MAX_BYTES) {
        return { ok: false, reason: "too-big" };
    }
    if (!looksLikeWav(bytes)) {
        return { ok: false, reason: "not-wav" };
    }

    const name = asText(file.name).trim() || "notification.wav";
    return { ok: true, data: bytesToBase64(bytes), name, bytes: bytes.length };
}

/** The current sound, or the reason the backend could not answer. */
function emptySound(reason: string): SoundStatusResult {
    return { ok: false, custom: false, name: "", bytes: 0, installs: 0, path: "", reason };
}

export async function soundStatus(): Promise<SoundStatusResult> {
    try {
        const answer = parse(await Promise.resolve(sound_status({ payload: "{}" })));
        if (!answer) {
            return emptySound("invalid-answer");
        }
        if (answer.ok !== true) {
            return emptySound(asText(answer.reason) || "unknown");
        }
        return {
            ok: true,
            custom: answer.custom === true,
            name: asText(answer.name),
            bytes: asNumber(answer.bytes),
            installs: asNumber(answer.installs),
            path: asText(answer.path),
        };
    } catch {
        return emptySound("call-failed");
    }
}

/** Store a WAV as the custom notification sound; the backend validates again. */
export async function setCustomSound(file: WavFileLike): Promise<SoundSetResult> {
    const read = await readWavFile(file);
    if (!read.ok || !read.data) {
        return { ok: false, custom: false, name: "", bytes: 0, installs: 0, reason: read.reason ?? "read-failed" };
    }
    try {
        const answer = parse(
            await Promise.resolve(sound_set({ payload: JSON.stringify({ data: read.data, name: read.name }) })),
        );
        if (!answer) {
            return { ok: false, custom: false, name: "", bytes: 0, installs: 0, reason: "invalid-answer" };
        }
        if (answer.ok !== true) {
            return {
                ok: false,
                custom: false,
                name: "",
                bytes: 0,
                installs: 0,
                reason: asText(answer.reason) || "unknown",
            };
        }
        resetSoundCache();
        return {
            ok: true,
            custom: answer.custom !== false,
            name: asText(answer.name) || read.name,
            bytes: asNumber(answer.bytes) || (read.bytes ?? 0),
            installs: asNumber(answer.installs),
        };
    } catch {
        return { ok: false, custom: false, name: "", bytes: 0, installs: 0, reason: "call-failed" };
    }
}

/** Drop the custom sound and go back to the shipped one. */
export async function resetSound(): Promise<SoundResetResult> {
    try {
        const answer = parse(await Promise.resolve(sound_reset({ payload: "{}" })));
        if (!answer) {
            return { ok: false, custom: false, installs: 0, reason: "invalid-answer" };
        }
        if (answer.ok !== true) {
            return { ok: false, custom: false, installs: 0, reason: asText(answer.reason) || "unknown" };
        }
        resetSoundCache();
        return { ok: true, custom: false, installs: asNumber(answer.installs) };
    } catch {
        return { ok: false, custom: false, installs: 0, reason: "call-failed" };
    }
}

type SoundDataResult = {
    ok: boolean;
    custom: boolean;
    name: string;
    bytes: number;
    data: string;
    reason?: string;
};

async function soundData(): Promise<SoundDataResult> {
    try {
        const answer = parse(await Promise.resolve(sound_get({ payload: "{}" })));
        if (!answer) {
            return { ok: false, custom: false, name: "", bytes: 0, data: "", reason: "invalid-answer" };
        }
        if (answer.ok !== true) {
            return {
                ok: false,
                custom: false,
                name: "",
                bytes: 0,
                data: "",
                reason: asText(answer.reason) || "unknown",
            };
        }
        return {
            ok: true,
            custom: answer.custom === true,
            name: asText(answer.name),
            bytes: asNumber(answer.bytes),
            data: asText(answer.data),
        };
    } catch {
        return { ok: false, custom: false, name: "", bytes: 0, data: "", reason: "call-failed" };
    }
}

/** The decoded WAV as a data URL; null until a sound is actually available. */
let cachedUrl: string | null = null;

/** Forget the in-memory data URL; the next toast re-reads the backend. */
export function resetSoundCache(): void {
    cachedUrl = null;
}

function playUrl(url: string): void {
    try {
        if (typeof Audio === "undefined") {
            return;
        }
        const audio = new Audio(url);
        const played: Promise<void> | undefined = audio.play();
        // Autoplay policies reject without a user gesture; a toast must never throw.
        if (played) {
            void played.catch((): void => undefined);
        }
    } catch {
        // A blocked or broken audio device is not an error worth surfacing.
    }
}

/**
 * Play the effective notification sound once. The data URL is cached in memory
 * and invalidated by setCustomSound/resetSound, so a burst of toasts does not
 * pull a base64 WAV through the backend bridge for every card.
 */
export async function playNotificationSound(): Promise<void> {
    try {
        if (cachedUrl) {
            playUrl(cachedUrl);
            return;
        }
        const answer = await soundData();
        if (!answer.ok || !answer.data) {
            return;
        }
        cachedUrl = "data:audio/wav;base64," + answer.data;
        playUrl(cachedUrl);
    } catch {
        // A missing backend or a bad payload stays silent.
    }
}
