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

test("prefetchOverlayIcons parses the helper counts", async () => {
    resetCallables();
    let seen = null;
    setCallable("overlay_prefetch_icons", (args) => {
        seen = args;
        return JSON.stringify({
            ok: true,
            downloaded: 4,
            failed: 1,
            output: "icons: manifest=5 cached=0 downloaded=4 failed=1",
        });
    });
    const result = await overlay.prefetchOverlayIcons("D:\\Games\\X\\X.exe");
    assert.equal(result.ok, true);
    assert.equal(result.downloaded, 4);
    assert.equal(result.failed, 1);
    assert.equal(JSON.parse(seen.payload).exePath, "D:\\Games\\X\\X.exe");
});

test("prefetchOverlayIcons answers a helper-missing reason", async () => {
    resetCallables();
    setCallable("overlay_prefetch_icons", () => JSON.stringify({ ok: false, reason: "helper-missing" }));
    const result = await overlay.prefetchOverlayIcons("D:\\Games\\X\\X.exe");
    assert.equal(result.ok, false);
    assert.equal(result.reason, "helper-missing");
});

