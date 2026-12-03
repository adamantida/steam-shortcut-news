/**
 * Contract tests for the compact game-page panel model
 * (frontend/core/achievement-panel.ts).
 *
 * Run with: node --test tests/achievement-panel.test.mjs    (Node 24+, type stripping)
 *
 * The panel renders only what this module selects: the featured unlock, the
 * earned row, the locked row and their +N overflow. Those rules are tested here;
 * the component is checked live in Steam.
 */
import test from "node:test";
import assert from "node:assert/strict";

import {
    PANEL_EARNED_LIMIT,
    PANEL_LOCKED_LIMIT,
    latestUnlock,
    panelView,
} from "../frontend/core/achievement-panel.ts";

function achievement(apiname, overrides = {}) {
    return {
        apiname,
        displayName: apiname,
        description: "",
        icon: "",
        icongray: "",
        hidden: false,
        unlocked: false,
        ...overrides,
    };
}

function earned(apiname, unlockTime) {
    return achievement(apiname, { unlocked: true, unlockTime });
}

test("the row limits match the compact panel layout", () => {
    assert.equal(PANEL_EARNED_LIMIT, 8);
    assert.equal(PANEL_LOCKED_LIMIT, 6);
});

test("the featured achievement is the newest unlock", () => {
    const list = [earned("old", 1_700_000_000), earned("new", 1_800_000_000), earned("middle", 1_750_000_000)];
    assert.equal(latestUnlock(list)?.apiname, "new");
});

test("equal unlock times keep the schema order", () => {
    const list = [earned("first", 1_700_000_000), earned("second", 1_700_000_000)];
    assert.equal(latestUnlock(list)?.apiname, "first");
});

test("locked achievements are never featured", () => {
    const list = [achievement("locked", { unlocked: false, unlockTime: 1_900_000_000 })];
    assert.equal(latestUnlock(list), null);
});

test("a game with nothing earned has no featured card", () => {
    assert.equal(latestUnlock([]), null);
    assert.equal(latestUnlock([achievement("locked")]), null);
});

test("earned entries without a timestamp still produce a featured card", () => {
    const list = [earned("first"), earned("second")];
    assert.equal(latestUnlock(list)?.apiname, "first");
});

test("a proven source splits earned and locked rows with their overflow", () => {
    const list = [
        ...Array.from({ length: 10 }, (_, index) => earned("earned-" + String(index), 1_700_000_000 + index)),
        ...Array.from({ length: 8 }, (_, index) => achievement("locked-" + String(index))),
    ];
    const view = panelView(list, true);
    assert.equal(view.mode, "split");
    assert.equal(view.featured?.apiname, "earned-9");
    assert.equal(view.totals.total, 18);
    assert.equal(view.totals.earned, 10);
    assert.equal(view.totals.locked, 8);
    assert.equal(view.earned.items.length, PANEL_EARNED_LIMIT);
    assert.equal(view.earned.overflow, 2);
    assert.equal(view.locked.items.length, PANEL_LOCKED_LIMIT);
    assert.equal(view.locked.overflow, 2);
    assert.equal(view.all.items.length, 0);
});

test("a list-only game gets one neutral row and no featured card", () => {
    const list = Array.from({ length: 12 }, (_, index) =>
        achievement("entry-" + String(index), { unlocked: index < 3 ? true : null }),
    );
    const view = panelView(list, false);
    assert.equal(view.mode, "all");
    assert.equal(view.featured, null);
    assert.equal(view.all.items.length, PANEL_EARNED_LIMIT);
    assert.equal(view.all.overflow, 4);
    assert.equal(view.earned.items.length, 0);
    assert.equal(view.locked.items.length, 0);
});

test("an empty list is safe", () => {
    const view = panelView([], true);
    assert.equal(view.totals.total, 0);
    assert.equal(view.featured, null);
    assert.equal(view.earned.items.length, 0);
    assert.equal(view.locked.items.length, 0);
    assert.equal(view.all.items.length, 0);
});

test("the panel never mutates the achievement list", () => {
    const list = [earned("b", 1_700_000_000), achievement("a"), achievement("c")];
    const snapshot = list.map((row) => ({ ...row }));
    panelView(list, true);
    panelView(list, false);
    assert.deepEqual(list, snapshot);
});
