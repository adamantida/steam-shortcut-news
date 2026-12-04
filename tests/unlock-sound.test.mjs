/**
 * The client toast and the in-game overlay both know about an unlock; only one
 * of them may play the sound, and the overlay needs the human title even when
 * the game has no `steam_settings\achievements.json`.
 *
 * Run with: node --test tests/unlock-sound.test.mjs    (Node 24+, type stripping)
 */
import test from "node:test";
import assert from "node:assert/strict";

import { resetCallables, setCallable } from "./helpers/steambrew-stub.mjs";

const unlocks = await import("../frontend/core/unlocks.ts");
const overlay = await import("../frontend/core/overlay.ts");

function event(overrides = {}) {
    return {
        appid: 3625660887,
        steamAppId: 4348910,
        gameName: "Probably Stolen",
        achievement: {
            apiname: "ACH_TUTORIAL",
            displayName: "First Steps",
            description: "Finish the tutorial.",
            icon: "",
            icongray: "",
            hidden: false,
            unlocked: true,
        },
        source: "gse",
        ...overrides,
    };
}

test("shouldPlayClientSound skips the sound the overlay already played", () => {
    assert.equal(unlocks.shouldPlayClientSound(event({ overlay: true }), true), false);
    assert.equal(unlocks.shouldPlayClientSound(event({ overlay: false }), true), true);
    assert.equal(unlocks.shouldPlayClientSound(event(), true), true);
    assert.equal(unlocks.shouldPlayClientSound(event({ overlay: true }), false), false);
    assert.equal(unlocks.shouldPlayClientSound(event(), false), false);
});

test("syncOverlayIcons sends the human title and description", async () => {
    resetCallables();
    let seen = null;
    setCallable("overlay_icons", (args) => {
        seen = args;
        return JSON.stringify({ ok: true, count: 1 });
    });
    const result = await overlay.syncOverlayIcons(
        "D:\\Games\\Probably Stolen v1.0.0.13a\\Probably Stolen.exe",
        4348910,
        [
            {
                apiname: "ACH_TUTORIAL",
                icon: "https://shared.fastly.steamstatic.com/a.jpg",
                icongray: "",
                globalPercent: 4.2,
                displayName: "First Steps",
                description: "Finish the tutorial.",
            },
        ],
    );
    assert.equal(result.ok, true);
    assert.equal(result.count, 1);
    const payload = JSON.parse(seen.payload);
    assert.equal(payload.icons.length, 1);
    assert.equal(payload.icons[0].name, "ACH_TUTORIAL");
    assert.equal(payload.icons[0].displayName, "First Steps");
    assert.equal(payload.icons[0].description, "Finish the tutorial.");
    assert.equal(payload.icons[0].percent, 4.2);
});

test("syncOverlayIcons keeps an entry with a title but no icon", async () => {
    resetCallables();
    let seen = null;
    setCallable("overlay_icons", (args) => {
        seen = args;
        return JSON.stringify({ ok: true, count: 1 });
    });
    const result = await overlay.syncOverlayIcons("D:\\Games\\X\\X.exe", 1, [
        { apiname: "ACH_1", icon: "", icongray: "", displayName: "One", description: "" },
    ]);
    assert.equal(result.ok, true);
    const payload = JSON.parse(seen.payload);
    assert.equal(payload.icons[0].name, "ACH_1");
    assert.equal(payload.icons[0].displayName, "One");
});

test("overlayIconSignature changes with the list and stays stable otherwise", () => {
    const one = [{ apiname: "ACH_1", icon: "https://x/a.jpg", icongray: "", displayName: "One" }];
    const two = [
        { apiname: "ACH_1", icon: "https://x/a.jpg", icongray: "", displayName: "One" },
        { apiname: "ACH_2", icon: "https://x/b.jpg", icongray: "", displayName: "Two" },
    ];
    const signature = overlay.overlayIconSignature(1, one);
    assert.equal(overlay.overlayIconSignature(1, one), signature);
    assert.notEqual(overlay.overlayIconSignature(2, one), signature);
    assert.notEqual(overlay.overlayIconSignature(1, two), signature);
    assert.notEqual(
        overlay.overlayIconSignature(1, [{ ...one[0], displayName: "Renamed" }]),
        signature,
    );
});

test("storeOverlayIcons parses the backend counts", async () => {
    resetCallables();
    let seen = null;
    setCallable("overlay_store_icons", (args) => {
        seen = args;
        return JSON.stringify({ ok: true, stored: 4, skipped: 1, failed: 1 });
    });
    const result = await overlay.storeOverlayIcons("D:\\Games\\X\\X.exe", 4348910, [
        { name: "ACH_1", data: "iVBORw0KGgo=" },
    ]);
    assert.equal(result.ok, true);
    assert.equal(result.stored, 4);
    assert.equal(result.skipped, 1);
    assert.equal(result.failed, 1);
    const payload = JSON.parse(seen.payload);
    assert.equal(payload.steamAppId, 4348910);
    assert.equal(payload.icons[0].name, "ACH_1");
});

test("cacheOverlayIcons fetches only missing names in batches of five", async () => {
    resetCallables();
    const calls = [];
    setCallable("overlay_store_icons", (args) => {
        const payload = JSON.parse(args.payload);
        calls.push(payload.icons.map((icon) => icon.name));
        return JSON.stringify({ ok: true, stored: payload.icons.length, skipped: 0, failed: 0 });
    });
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const savedFetch = globalThis.fetch;
    globalThis.fetch = async () => ({ ok: true, arrayBuffer: async () => png.buffer });
    try {
        const achievements = Array.from({ length: 7 }, (_, index) => ({
            apiname: "ACH_" + String(index),
            icon: "https://shared.fastly.steamstatic.com/" + String(index) + ".jpg",
            icongray: "",
            displayName: "Name " + String(index),
            description: "",
        }));
        const missing = achievements.map((item) => item.apiname);
        missing.push("NOT_IN_LIST");
        const stored = await overlay.cacheOverlayIcons("D:\\Games\\X\\X.exe", 4348910, achievements, missing);
        assert.equal(stored, 7);
        assert.deepEqual(calls, [["ACH_0", "ACH_1", "ACH_2", "ACH_3", "ACH_4"], ["ACH_5", "ACH_6"]]);
    } finally {
        globalThis.fetch = savedFetch;
    }
});

test("cacheOverlayIcons skips a fetch that returns no bytes", async () => {
    resetCallables();
    let storedCalls = 0;
    setCallable("overlay_store_icons", () => {
        storedCalls += 1;
        return JSON.stringify({ ok: true, stored: 1, skipped: 0, failed: 0 });
    });
    const savedFetch = globalThis.fetch;
    globalThis.fetch = async () => ({ ok: false, arrayBuffer: async () => new ArrayBuffer(0) });
    try {
        const stored = await overlay.cacheOverlayIcons("D:\\Games\\X\\X.exe", 4348910, [
            { apiname: "ACH_1", icon: "https://shared.fastly.steamstatic.com/1.jpg", icongray: "", displayName: "One", description: "" },
        ], ["ACH_1"]);
        assert.equal(stored, 0);
        assert.equal(storedCalls, 0);
    } finally {
        globalThis.fetch = savedFetch;
    }
});


test("primeUnlockBaseline keeps a new store's first unlock fresh", () => {
    const now = 1000;
    const earned = {
        first: { earned: true, time: now },
        old: { earned: true, time: now - 3600 },
        unknown: { earned: true, time: 0 },
    };
    assert.deepEqual([...unlocks.primeUnlockBaseline(earned, true, now, 600)].sort(), ["old"]);
    assert.deepEqual(
        [...unlocks.primeUnlockBaseline(earned, false, now, 600)].sort(),
        ["old", "unknown"],
    );
    const previous = unlocks.primeUnlockBaseline(earned, true, now, 600);
    assert.deepEqual(
        unlocks.newEarnedNames(previous, new Set(["first", "old", "unknown"])).sort(),
        ["first", "unknown"],
    );
});
