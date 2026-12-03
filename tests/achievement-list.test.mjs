/**
 * Contract tests for the achievement list model (frontend/core/achievement-list.ts).
 *
 * Run with: node --test tests/achievement-list.test.mjs    (Node 24+, type stripping)
 *
 * Both achievement surfaces (the plugin page tab and the game-page right
 * column) render what this module decides, so the rarity threshold, the
 * earned/locked split, the filter, the search and the four sort orders are
 * tested here instead of through screenshots.
 */
import test from "node:test";
import assert from "node:assert/strict";

import {
    RARE_PERCENT,
    achievementTotals,
    availableFilters,
    availableSorts,
    buildAchievementList,
    isRare,
} from "../frontend/core/achievement-list.ts";

const HIDDEN_LABEL = "Скрытое достижение";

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

function options(overrides = {}) {
    return {
        filter: "all",
        sort: "default",
        query: "",
        showHidden: false,
        hiddenLabel: HIDDEN_LABEL,
        progressKnown: true,
        language: "english",
        ...overrides,
    };
}

/** The rendered order, flattened over the groups. */
function ids(list, overrides = {}) {
    return buildAchievementList(list, options(overrides)).groups.flatMap((group) =>
        group.items.map((item) => item.apiname),
    );
}

test("the rarity threshold matches Steam's ten percent", () => {
    assert.equal(RARE_PERCENT, 10);
    assert.equal(isRare(achievement("ten", { globalPercent: 10 })), true, "exactly 10% is rare");
    assert.equal(isRare(achievement("above", { globalPercent: 10.1 })), false);
    assert.equal(isRare(achievement("zero", { globalPercent: 0 })), true);
    assert.equal(isRare(achievement("unknown")), false, "an unknown percentage is not rare");
    assert.equal(isRare(achievement("nan", { globalPercent: Number.NaN })), false);
});

test("totals keep earned, locked and unknown apart", () => {
    const totals = achievementTotals([
        achievement("earned", { unlocked: true, globalPercent: 5 }),
        achievement("earned-common", { unlocked: true, globalPercent: 40 }),
        achievement("locked-rare", { unlocked: false, globalPercent: 2 }),
        achievement("unknown", { unlocked: null }),
    ]);
    assert.deepEqual(totals, {
        total: 4,
        earned: 2,
        locked: 1,
        rareEarned: 1,
        rareTotal: 2,
        rarityKnown: 3,
    });
});

test("the earned and locked filters never treat unknown progress as a fact", () => {
    const list = [
        achievement("earned", { unlocked: true }),
        achievement("locked", { unlocked: false }),
        achievement("unknown", { unlocked: null }),
    ];
    assert.deepEqual(ids(list, { filter: "earned" }), ["earned"]);
    assert.deepEqual(ids(list, { filter: "locked" }), ["locked"]);
    assert.deepEqual(ids(list, { filter: "all" }), ["earned", "locked", "unknown"]);
});

test("the rare and common filters only use known percentages", () => {
    const list = [
        achievement("rare", { unlocked: false, globalPercent: 4 }),
        achievement("common", { unlocked: false, globalPercent: 55 }),
        achievement("unknown", { unlocked: false }),
    ];
    assert.deepEqual(ids(list, { filter: "rare" }), ["rare"]);
    assert.deepEqual(ids(list, { filter: "common" }), ["common"]);
});

test("search matches the visible name and description, case-insensitively", () => {
    const list = [
        achievement("boss", { displayName: "Первая кровь", description: "Победите босса" }),
        achievement("cards", { displayName: "Collector", description: "Find 10 cards" }),
    ];
    assert.deepEqual(ids(list, { query: "  БОСС " }), ["boss"]);
    assert.deepEqual(ids(list, { query: "cards" }), ["cards"]);
    assert.deepEqual(ids(list, { query: "zzz" }), []);
    assert.deepEqual(ids(list, { query: "" }), ["boss", "cards"]);
});

test("a concealed hidden achievement never matches its secret text", () => {
    const list = [
        achievement("secret", {
            hidden: true,
            unlocked: false,
            displayName: "Секрет",
            description: "Убейте короля",
        }),
    ];
    assert.deepEqual(ids(list, { query: "короля" }), [], "the secret description must not leak");
    assert.deepEqual(ids(list, { query: "секрет" }), [], "the secret name must not leak either");
    assert.deepEqual(ids(list, { query: "скрытое" }), ["secret"], "the row matches its displayed label");
    assert.deepEqual(ids(list, { query: "короля", showHidden: true }), ["secret"], "the setting reveals the text");
});

test("an earned hidden achievement shows its real text", () => {
    const list = [
        achievement("revealed", {
            hidden: true,
            unlocked: true,
            displayName: "Тайна",
            description: "Секрет раскрыт",
        }),
    ];
    assert.deepEqual(ids(list, { query: "тайна" }), ["revealed"]);
    assert.deepEqual(ids(list, { query: "раскрыт" }), ["revealed"]);
});

test("the default order is the schema order Steam returned", () => {
    const list = [achievement("b"), achievement("a"), achievement("c")];
    assert.deepEqual(ids(list), ["b", "a", "c"]);
});

test("sorting by rarity puts the rarest first and unknown percentages last", () => {
    const list = [
        achievement("unknown", { globalPercent: undefined }),
        achievement("common", { globalPercent: 30 }),
        achievement("rarest", { globalPercent: 2 }),
        achievement("rare", { globalPercent: 10 }),
    ];
    assert.deepEqual(ids(list, { sort: "rarity" }), ["rarest", "rare", "common", "unknown"]);
});

test("sorting by unlock date puts the newest unlock first", () => {
    const list = [
        achievement("locked", { unlocked: false }),
        achievement("old", { unlocked: true, unlockTime: 1_700_000_000 }),
        achievement("recent", { unlocked: true, unlockTime: 1_800_000_000 }),
        achievement("no-time", { unlocked: true }),
    ];
    assert.deepEqual(ids(list, { sort: "unlocked" }), ["recent", "old", "no-time", "locked"]);
});

test("sorting by name follows the client locale", () => {
    const english = [
        achievement("c", { displayName: "Cairn" }),
        achievement("a", { displayName: "Ancestors" }),
        achievement("b", { displayName: "Baldur" }),
    ];
    assert.deepEqual(ids(english, { sort: "name" }), ["a", "b", "c"]);

    const russian = [
        achievement("ya", { displayName: "Ярлык" }),
        achievement("a", { displayName: "Анкета" }),
    ];
    assert.deepEqual(ids(russian, { sort: "name", language: "russian" }), ["a", "ya"]);
});

test("a proven source splits earned and locked into two ordered groups", () => {
    const result = buildAchievementList(
        [achievement("locked", { unlocked: false }), achievement("earned", { unlocked: true })],
        options(),
    );
    assert.deepEqual(
        result.groups.map((group) => group.key),
        ["earned", "locked"],
    );
    assert.deepEqual(
        result.groups.map((group) => group.items.length),
        [1, 1],
    );
    assert.equal(result.shown, 2);
});

test("without a progress source there is one neutral group and no split", () => {
    const result = buildAchievementList(
        [
            achievement("earned", { unlocked: true }),
            achievement("locked", { unlocked: false }),
            achievement("unknown", { unlocked: null }),
        ],
        options({ progressKnown: false }),
    );
    assert.deepEqual(
        result.groups.map((group) => group.key),
        ["all"],
    );
    assert.equal(result.groups[0].items.length, 3);
    assert.equal(result.shown, 3);
});

test("a filter that matches nothing returns no groups but keeps the header totals", () => {
    const result = buildAchievementList([achievement("earned", { unlocked: true })], options({ filter: "locked" }));
    assert.deepEqual(result.groups, []);
    assert.equal(result.shown, 0);
    assert.equal(result.totals.total, 1);
});

test("building the list never mutates the input array or its rows", () => {
    const list = [achievement("b", { globalPercent: 50 }), achievement("a", { globalPercent: 5 })];
    const snapshot = list.map((row) => ({ ...row }));
    buildAchievementList(list, options({ sort: "rarity", query: "a" }));
    assert.deepEqual(list, snapshot);
});

test("filters and sorts are only offered when their data exists", () => {
    assert.deepEqual(availableFilters(false, false), ["all"]);
    assert.deepEqual(availableFilters(true, false), ["all", "earned", "locked"]);
    assert.deepEqual(availableFilters(false, true), ["all", "rare", "common"]);
    assert.deepEqual(availableFilters(true, true), ["all", "earned", "locked", "rare", "common"]);

    assert.deepEqual(availableSorts(false), ["default", "rarity", "name"]);
    assert.deepEqual(availableSorts(true), ["default", "rarity", "unlocked", "name"]);
});
