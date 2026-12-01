/**
 * Behaviour tests for the notification-sound library (frontend/core/sound.ts, #28).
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

test("usableSoundName accepts a bare file name and rejects the rest", () => {
    assert.equal(sound.usableSoundName("default.wav"), "default.wav");
    assert.equal(sound.usableSoundName("  mathwave.wav  "), "mathwave.wav");
    assert.equal(sound.usableSoundName(""), "");
    assert.equal(sound.usableSoundName("   "), "");
    assert.equal(sound.usableSoundName("."), "");
    assert.equal(sound.usableSoundName(".."), "");
    assert.equal(sound.usableSoundName("folder/default.wav"), "", "a list entry is a bare name");
    assert.equal(sound.usableSoundName("folder\\default.wav"), "", "a backslash is a path too");
    assert.equal(sound.usableSoundName("bad\u0000name.wav"), "", "a control character is not a name");
    assert.equal(sound.usableSoundName(undefined), "");
    assert.equal(sound.usableSoundName(42), "");
});

test("soundList normalises the folder, the selection and the entries", async () => {
    resetCallables();
    let seen = null;
    setCallable("sound_list", (args) => {
        seen = args;
        return JSON.stringify({
            ok: true,
            dir: "C:/Users/x/AppData/Roaming/shcut-news/sounds",
            selected: "mathwave.wav",
            sounds: [
                { name: "default.wav", bytes: 120000 },
                { name: "mathwave.wav", bytes: 80000 },
                { name: "  spaced.wav  ", bytes: 10 },
                { name: "", bytes: 1 },
                { name: "..", bytes: 2 },
                { name: "folder/x.wav", bytes: 3 },
                { name: "bad\u0000name.wav", bytes: 4 },
                { name: 42, bytes: 5 },
                null,
                { name: "no-bytes.wav" },
            ],
        });
    });
    const list = await sound.soundList();
    assert.deepEqual(seen, { payload: "{}" }, "the callable takes a JSON payload string");
    assert.equal(list.ok, true);
    assert.match(list.dir, /sounds$/);
    assert.equal(list.selected, "mathwave.wav");
    assert.deepEqual(
        list.sounds.map((entry) => entry.name),
        ["default.wav", "mathwave.wav", "spaced.wav", "no-bytes.wav"],
        "junk names are dropped, a missing size becomes 0",
    );
    assert.equal(list.sounds[0].bytes, 120000);
    assert.equal(list.sounds[3].bytes, 0);

    // A selected name that is not a bare file name is not repeated as one.
    setCallable("sound_list", () =>
        JSON.stringify({ ok: true, dir: "C:/sounds", selected: "folder/x.wav", sounds: [] }),
    );
    const badSelected = await sound.soundList();
    assert.equal(badSelected.selected, "", "an unusable selection reads as none");
});

test("an empty folder is a valid answer, not a failure", async () => {
    resetCallables();
    setCallable("sound_list", () => JSON.stringify({ ok: true, dir: "C:/sounds", selected: "", sounds: [] }));
    const list = await sound.soundList();
    assert.equal(list.ok, true);
    assert.deepEqual(list.sounds, []);
    assert.equal(list.selected, "");
    assert.equal(list.dir, "C:/sounds");
});

test("soundList explains backend failures and never throws", async () => {
    resetCallables();
    setCallable("sound_list", () => JSON.stringify({ ok: false, reason: "no-appdata" }));
    const failed = await sound.soundList();
    assert.equal(failed.ok, false);
    assert.equal(failed.reason, "no-appdata");
    assert.deepEqual(failed.sounds, []);

    setCallable("sound_list", () => "not json at all");
    assert.equal((await sound.soundList()).reason, "invalid-answer");

    setCallable("sound_list", () => JSON.stringify({ ok: true, dir: "C:/x", selected: "", sounds: "nope" }));
    const noArray = await sound.soundList();
    assert.equal(noArray.ok, true);
    assert.deepEqual(noArray.sounds, [], "a broken sounds field is an empty list");

    resetCallables();
    const missing = await sound.soundList();
    assert.equal(missing.ok, false);
    assert.equal(missing.reason, "call-failed", "a missing backend is a failure, not a throw");
});

test("selectSound sends the name and reports the selection", async () => {
    resetCallables();
    let seen = null;
    setCallable("sound_select", (args) => {
        seen = JSON.parse(args.payload);
        return JSON.stringify({ ok: true, selected: seen.name });
    });
    const selected = await sound.selectSound("mathwave.wav");
    assert.deepEqual(seen, { name: "mathwave.wav" });
    assert.equal(selected.ok, true);
    assert.equal(selected.selected, "mathwave.wav");

    // An unusable name is refused before the backend is asked: sound_select is
    // not registered here, so a call would throw and fail the test.
    resetCallables();
    for (const bad of ["", "   ", "..", "folder/x.wav"]) {
        const refused = await sound.selectSound(bad);
        assert.equal(refused.ok, false);
        assert.equal(refused.reason, "invalid-name", "refused: " + JSON.stringify(bad));
    }

    setCallable("sound_select", () => JSON.stringify({ ok: false, reason: "not-found" }));
    const missing = await sound.selectSound("gone.wav");
    assert.equal(missing.ok, false);
    assert.equal(missing.reason, "not-found");
    assert.equal(missing.selected, "");

    resetCallables();
    assert.equal((await sound.selectSound("default.wav")).reason, "call-failed");
});

test("playSound plays one named preset and the selected one without a name", async () => {
    delete globalThis.Audio;
    resetCallables();
    const payloads = [];
    setCallable("sound_get", (args) => {
        payloads.push(JSON.parse(args.payload));
        return JSON.stringify({ ok: true, name: "x.wav", bytes: 12, data: "UklGRg==" });
    });

    await sound.playSound("mathwave.wav");
    await sound.playSound();
    assert.deepEqual(payloads, [{ name: "mathwave.wav" }, {}], "a name is only sent when one is given");

    // A broken or refusing backend stays silent.
    setCallable("sound_get", () => JSON.stringify({ ok: false, reason: "no-appdata" }));
    await sound.playSound("mathwave.wav");
    resetCallables();
    await sound.playSound("mathwave.wav");
});

test("playNotificationSound caches the selected sound and selectSound clears it", async () => {
    delete globalThis.Audio;
    resetCallables();
    let calls = 0;
    setCallable("sound_get", () => {
        calls += 1;
        return JSON.stringify({ ok: true, name: "default.wav", bytes: 64, data: "UklGRg==" });
    });
    setCallable("sound_select", (args) => JSON.stringify({ ok: true, selected: JSON.parse(args.payload).name }));

    sound.resetSoundCache();
    await sound.playNotificationSound();
    await sound.playNotificationSound();
    assert.equal(calls, 1, "the decoded sound is cached for the next toast");

    // Selecting another sound must drop the cached data URL.
    assert.equal((await sound.selectSound("mathwave.wav")).ok, true);
    await sound.playNotificationSound();
    assert.equal(calls, 2, "a new selection is read again");

    sound.resetSoundCache();
    await sound.playNotificationSound();
    assert.equal(calls, 3, "resetSoundCache forces a fresh read");
});
