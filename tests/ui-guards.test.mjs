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

import { shouldReloadNews, stillOn } from "../frontend/core/ui-guards.ts";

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
