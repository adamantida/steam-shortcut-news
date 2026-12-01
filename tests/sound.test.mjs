/**
 * Behaviour tests for the custom notification sound (frontend/core/sound.ts, #28).
 *
 * Run with: node --test tests/sound.test.mjs    (Node 24+, type stripping)
 *
 * The module imports backend.ts, which the test loader points at the local
 * "@steambrew/client" stub, so every backend answer is a setCallable() fake.
 */
import test from "node:test";
import assert from "node:assert/strict";

import { resetCallables, setCallable } from "./helpers/steambrew-stub.mjs";

const sound = await import("../frontend/core/sound.ts");

/** A minimal RIFF/WAVE container: 12 header bytes plus silence. */
function wavBytes(length = 44) {
    const size = Math.max(12, length);
    const bytes = new Uint8Array(size);
    bytes.set([0x52, 0x49, 0x46, 0x46], 0); // RIFF
    const riffSize = size - 8;
    bytes[4] = riffSize & 0xff;
    bytes[5] = (riffSize >> 8) & 0xff;
    bytes[6] = (riffSize >> 16) & 0xff;
    bytes[7] = (riffSize >> 24) & 0xff;
    bytes.set([0x57, 0x41, 0x56, 0x45], 8); // WAVE
    return bytes;
}

/** A structural File: name, size and arrayBuffer() are all readWavFile needs. */
function fakeFile(name, bytes, overrides = {}) {
    return {
        name,
        size: bytes.length,
        arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
        ...overrides,
    };
}

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);

test("looksLikeWav accepts only RIFF containers that declare WAVE", () => {
    assert.equal(sound.looksLikeWav(wavBytes(44)), true);
    assert.equal(
        sound.looksLikeWav(new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x41, 0x56, 0x45])),
        true,
        "an empty but well-formed header is still a wav",
    );
    assert.equal(
        sound.looksLikeWav(new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x41, 0x56, 0x49, 0x20])),
        false,
        "RIFF AVI is not a wav",
    );
    assert.equal(sound.looksLikeWav(PNG), false, "a PNG is not a wav");
    assert.equal(sound.looksLikeWav(new Uint8Array([0x52, 0x49, 0x46, 0x46])), false, "a truncated header is rejected");
    assert.equal(sound.looksLikeWav(new Uint8Array(0)), false);
    assert.equal(sound.looksLikeWav(undefined), false, "a missing buffer must not throw");
});

test("readWavFile returns base64 plus name and size for a real wav", async () => {
    const bytes = wavBytes(64);
    const result = await sound.readWavFile(fakeFile("my sound.wav", bytes));
    assert.equal(result.ok, true);
    assert.equal(result.reason, undefined);
    assert.equal(result.name, "my sound.wav");
    assert.equal(result.bytes, 64);
    assert.equal(result.data, Buffer.from(bytes).toString("base64"));
});

test("readWavFile rejects an oversized file without reading it", async () => {
    assert.equal(sound.SOUND_MAX_BYTES, 2 * 1024 * 1024, "the cap is 2 MB");
    let read = false;
    const file = {
        name: "huge.wav",
        size: sound.SOUND_MAX_BYTES + 1,
        arrayBuffer: async () => {
            read = true;
            return new ArrayBuffer(0);
        },
    };
    const result = await sound.readWavFile(file);
    assert.equal(result.ok, false);
    assert.equal(result.reason, "too-big");
    assert.equal(read, false, "the declared size alone must reject it");
});

test("readWavFile rejects a non-wav and an unreadable file", async () => {
    const notWav = await sound.readWavFile(fakeFile("icon.png", PNG));
    assert.equal(notWav.ok, false);
    assert.equal(notWav.reason, "not-wav");

    const broken = {
        name: "broken.wav",
        size: 44,
        arrayBuffer: async () => {
            throw new Error("disk gone");
        },
    };
    const unreadable = await sound.readWavFile(broken);
    assert.equal(unreadable.ok, false);
    assert.equal(unreadable.reason, "read-failed");

    const empty = await sound.readWavFile(undefined);
    assert.equal(empty.ok, false);
    assert.equal(empty.reason, "read-failed");
});

test("bytesToBase64 matches Node's Buffer for every tail length", () => {
    for (let length = 0; length <= 5; length += 1) {
        const bytes = Uint8Array.from({ length }, (_, index) => (index * 37 + 11) & 0xff);
        assert.equal(sound.bytesToBase64(bytes), Buffer.from(bytes).toString("base64"), "length " + String(length));
    }
});

test("soundStatus normalises the backend answer and its failures", async () => {
    resetCallables();
    let seen = null;
    setCallable("sound_status", (args) => {
        seen = args;
        return JSON.stringify({
            ok: true,
            custom: true,
            name: "mine.wav",
            bytes: 2048,
            installs: 3,
            path: "C:\\Users\\x\\AppData\\Roaming\\shcut-news",
        });
    });
    const status = await sound.soundStatus();
    assert.deepEqual(seen, { payload: "{}" }, "the callable takes a JSON payload string");
    assert.equal(status.ok, true);
    assert.equal(status.custom, true);
    assert.equal(status.name, "mine.wav");
    assert.equal(status.bytes, 2048);
    assert.equal(status.installs, 3);
    assert.match(status.path, /shcut-news$/);

    setCallable("sound_status", () => JSON.stringify({ ok: false, reason: "no-appdata" }));
    const failed = await sound.soundStatus();
    assert.equal(failed.ok, false);
    assert.equal(failed.reason, "no-appdata");
    assert.equal(failed.custom, false, "a failure must not claim a custom sound");

    setCallable("sound_status", () => "not json at all");
    assert.equal((await sound.soundStatus()).reason, "invalid-answer");

    resetCallables();
    assert.equal((await sound.soundStatus()).reason, "call-failed", "a missing backend is a failure, not a throw");
});

test("setCustomSound sends the validated bytes and never the raw file", async () => {
    resetCallables();
    let payload = null;
    setCallable("sound_set", (args) => {
        payload = JSON.parse(args.payload);
        return JSON.stringify({ ok: true, custom: true, name: payload.name, bytes: 64, installs: 2 });
    });
    const bytes = wavBytes(64);
    const result = await sound.setCustomSound(fakeFile("mine.wav", bytes));
    assert.equal(result.ok, true);
    assert.equal(result.installs, 2);
    assert.equal(result.name, "mine.wav");
    assert.equal(payload.name, "mine.wav");
    assert.equal(payload.data, Buffer.from(bytes).toString("base64"));

    // A bad file must be rejected before the backend is asked: sound_set is not
    // registered here, so a call would throw and fail the test.
    resetCallables();
    const rejected = await sound.setCustomSound(fakeFile("icon.png", PNG));
    assert.equal(rejected.ok, false);
    assert.equal(rejected.reason, "not-wav");

    setCallable("sound_set", () => JSON.stringify({ ok: false, reason: "write-failed" }));
    const writeFailed = await sound.setCustomSound(fakeFile("mine.wav", bytes));
    assert.equal(writeFailed.ok, false);
    assert.equal(writeFailed.reason, "write-failed");
});

test("resetSound reports the shipped default", async () => {
    resetCallables();
    setCallable("sound_reset", (args) => {
        assert.deepEqual(args, { payload: "{}" });
        return JSON.stringify({ ok: true, custom: false, installs: 2 });
    });
    const result = await sound.resetSound();
    assert.equal(result.ok, true);
    assert.equal(result.custom, false);
    assert.equal(result.installs, 2);

    setCallable("sound_reset", () => JSON.stringify({ ok: false, reason: "write-failed" }));
    const failed = await sound.resetSound();
    assert.equal(failed.ok, false);
    assert.equal(failed.reason, "write-failed");
});

test("playNotificationSound caches the data URL and stays silent on failure", async () => {
    // Node has no Audio element: the player must return quietly, not throw.
    delete globalThis.Audio;
    resetCallables();
    let calls = 0;
    setCallable("sound_get", () => {
        calls += 1;
        return JSON.stringify({ ok: true, custom: true, name: "mine.wav", bytes: 64, data: "UklGRg==" });
    });
    sound.resetSoundCache();
    await sound.playNotificationSound();
    await sound.playNotificationSound();
    assert.equal(calls, 1, "the decoded sound is cached for the next toast");

    sound.resetSoundCache();
    await sound.playNotificationSound();
    assert.equal(calls, 2, "a sound change clears the cache");

    // A backend that cannot answer (no sound_get) must not throw either.
    sound.resetSoundCache();
    resetCallables();
    await sound.playNotificationSound();

    sound.resetSoundCache();
    setCallable("sound_get", () => JSON.stringify({ ok: false, reason: "no-appdata" }));
    await sound.playNotificationSound();
});
