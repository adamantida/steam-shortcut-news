/**
 * Contract tests for the pure UI guards (frontend/core/ui-guards.ts).
 *
 * Run with: node --test tests/ui-guards.test.mjs    (Node 24+, type stripping)
 *
 * The page, the news card and the side panel have no renderer in this suite
 * (tests/helpers/react-stub.mjs stubs the hooks), so the decisions those
 * components make after a click or an await are tested here as plain functions.
 */
import test from "node:test";
import assert from "node:assert/strict";

import { achievementsLoadKey, shouldReloadNews, stillOn } from "../frontend/core/ui-guards.ts";
import { LAYER, createActivationGuard, isActivationKey } from "../frontend/core/theme.ts";

test("the toast paints above the floating card", () => {
    // #61: the card host is appended after the toast host, so only a strictly
    // higher toast layer keeps the toast visible over the card.
    assert.ok(LAYER.floatingCard < LAYER.toast, "the toast layer must be above the card");
});

test("Enter and Space activate a Focusable, nothing else does", () => {
    // A3-7: one shared helper instead of three copies; "Spacebar" is the legacy key name.
    for (const key of ["Enter", " ", "Spacebar"]) {
        assert.equal(isActivationKey({ key }), true, key + " must activate");
    }
    for (const key of ["a", "Escape", "", "Tab", "ArrowDown"]) {
        assert.equal(isActivationKey({ key }), false, key + " must not activate");
    }
});

test("one gesture activates a control once", () => {
    // A3-6: a click can arrive as onClick and as onActivate; the second path is dropped.
    const guard = createActivationGuard();
    assert.equal(guard(1000), true);
    assert.equal(guard(1100), false, "the duplicate handler inside the same gesture is dropped");
    assert.equal(guard(1300), false, "still inside the window");
    assert.equal(guard(1400), true, "a later gesture passes again");
});

test("the activation guard is per control instance", () => {
    // A3-6: two different rows clicked quickly must both apply.
    const first = createActivationGuard();
    const second = createActivationGuard();
    assert.equal(first(1000), true);
    assert.equal(second(1000), true, "another control keeps its own window");
    assert.equal(first(1100), false);
    assert.equal(second(1100), false);
});

test("clicking another shortcut reloads the news", () => {
    assert.equal(shouldReloadNews(11, 22), true);
});

test("clicking the already selected shortcut is a no-op", () => {
    assert.equal(shouldReloadNews(22, 22), false);
});

test("the first selection and a cleared selection reload", () => {
    assert.equal(shouldReloadNews(null, 22), true);
    assert.equal(shouldReloadNews(22, null), true);
});

test("two empty selections do not reload", () => {
    assert.equal(shouldReloadNews(null, null), false);
});

test("a same-row click keeps the news owner claimed", () => {
    // The #34 regression: the click cleared newsOwner, the unchanged selection
    // never re-ran the news effect, and the News tab waited for a claim forever.
    let owner = 22;
    if (shouldReloadNews(22, 22)) {
        owner = null;
    }
    assert.equal(owner, 22);
});

test("a real selection change lets the effect claim the new owner", () => {
    let owner = 22;
    if (shouldReloadNews(22, 33)) {
        owner = null;
    }
    assert.equal(owner, null);
});

test("an async answer is accepted while its game is still open", () => {
    assert.equal(stillOn(22, 22), true);
});

test("an async answer is dropped after the page moved to another game", () => {
    assert.equal(stillOn(22, 33), false);
});

test("an async answer is dropped when no game page is open", () => {
    assert.equal(stillOn(22, null), false);
});

test("a guard without an action appid never matches", () => {
    assert.equal(stillOn(null, 22), false);
    assert.equal(stillOn(null, null), false);
});

/** The config fields the load reads, plus the display-only ones it must ignore. */
function config(overrides = {}) {
    return {
        apiKey: "KEY",
        language: "english",
        autoResolve: true,
        readEmulatorStores: true,
        showHiddenAchievements: false,
        showUnlockToasts: true,
        toastSound: true,
        ...overrides,
    };
}

const LOAD_BASE = { appid: 11, steamAppId: 2054970, refresh: 0 };

function loadKey(patch = {}) {
    return achievementsLoadKey({ ...LOAD_BASE, config: config(), ...patch });
}

test("a display-only setting keeps the achievements load key", () => {
    // A3-2: the store rebuilds the config object on any write, so identity alone
    // must not decide whether the panel reloads. These fields change nothing.
    const key = loadKey();
    for (const patch of [
        { showHiddenAchievements: true },
        { showUnlockToasts: false },
        { toastSound: false },
        { showHiddenAchievements: true, showUnlockToasts: false, toastSound: false },
    ]) {
        assert.equal(loadKey({ config: config(patch) }), key, "display-only field changed the key: " + JSON.stringify(patch));
    }
});

test("every field the load reads changes the achievements load key", () => {
    const key = loadKey();
    const changes = [
        { appid: 22 },
        { steamAppId: 570 },
        { refresh: 1 },
        { config: config({ apiKey: "OTHER" }) },
        { config: config({ apiKey: "" }) },
        { config: config({ language: "russian" }) },
        { config: config({ autoResolve: false }) },
        { config: config({ readEmulatorStores: false }) },
    ];
    for (const patch of changes) {
        assert.notEqual(loadKey(patch), key, "the load must rerun for " + JSON.stringify(patch));
    }
});

test("an unresolved mapping gets its own achievements load key", () => {
    const unresolved = loadKey({ steamAppId: null });
    assert.notEqual(unresolved, loadKey(), "the mapping appearing must reload");
    assert.notEqual(loadKey({ appid: null, steamAppId: null }), unresolved, "a different shortcut must reload");
    assert.equal(loadKey({ steamAppId: null }), unresolved, "the same unresolved shortcut keeps its key");
});

test("the key is stable for identical input and never looks like an empty string", () => {
    assert.equal(loadKey(), loadKey());
    assert.ok(loadKey().length > 0);
});

test("a late overlay answer does not paint the next game's panel", () => {
    const panel = { appid: 11, message: "" };
    const accept = (runAppid, message) => {
        if (stillOn(runAppid, panel.appid)) {
            panel.message = message;
        }
    };
    // The player opened another game while the install was still running.
    panel.appid = 22;
    accept(11, "installed");
    assert.equal(panel.message, "");
    // The answer for the game that is actually open still lands.
    accept(22, "installed");
    assert.equal(panel.message, "installed");
});
