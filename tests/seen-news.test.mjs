/**
 * Behaviour tests for the unread marker's state module (#94).
 *
 * Run with: node --import ./tests/helpers/register.mjs --test tests/seen-news.test.mjs
 *
 * The module only touches localStorage, so every case clears the table first and
 * the refusal cases swap in a throwing Storage for the duration of one test.
 */

import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";

import {
    SEEN_KEY,
    loadSeen,
    markSeen,
    newestEntry,
    sanitizeSeen,
    saveSeen,
    unreadGids,
} from "../frontend/core/news-seen.ts";

/** A complete NewsItem; only gid, url and date matter to the marker. */
function item(gid, date, url = "") {
    return { gid, title: "Post", url, contents: "", date, feedname: "feed", feedlabel: "Feed" };
}

beforeEach(() => {
    localStorage.clear();
});

/* ------------------------------------------------------------------ */
/* storage key                                                         */
/* ------------------------------------------------------------------ */

test("SEEN_KEY is the documented storage key", () => {
    assert.equal(SEEN_KEY, "steam-shortcut-news.seen-news");
});

/* ------------------------------------------------------------------ */
/* sanitizeSeen                                                        */
/* ------------------------------------------------------------------ */

test("sanitizeSeen keeps only complete entries with positive-integer keys", () => {
    const table = sanitizeSeen({
        "12": { gid: "g-12", date: 1700 },
        "13": { gid: "", date: 0 },
        abc: { gid: "g", date: 1 },
        "0": { gid: "g", date: 1 },
        "-4": { gid: "g", date: 1 },
        "1.5": { gid: "g", date: 1 },
        "14": { gid: 7, date: 1 },
        "15": { gid: "g", date: -1 },
        "16": { gid: "g", date: Number.POSITIVE_INFINITY },
        "17": { gid: "g", date: Number.NaN },
        "18": "not an entry",
        "19": null,
    });

    assert.deepEqual(Object.keys(table).sort(), ["12", "13"]);
    assert.deepEqual(table["12"], { gid: "g-12", date: 1700 });
    assert.deepEqual(table["13"], { gid: "", date: 0 });
});

test("sanitizeSeen rejects anything that is not a plain object", () => {
    for (const raw of [null, undefined, "text", 42, true, [], ["x"]]) {
        assert.deepEqual(sanitizeSeen(raw), {});
    }
});

test("sanitizeSeen caps the table at 500 entries by insertion order", () => {
    const raw = {};
    for (let appid = 1; appid <= 600; appid += 1) {
        raw[String(appid)] = { gid: "g-" + appid, date: appid };
    }

    const table = sanitizeSeen(raw);
    const keys = Object.keys(table);

    assert.equal(keys.length, 500);
    assert.equal(keys[0], "1", "the first inserted entry survives");
    assert.equal(keys[499], "500");
    assert.equal(table["501"], undefined, "entries past the cap are dropped");
});

/* ------------------------------------------------------------------ */
/* newestEntry                                                         */
/* ------------------------------------------------------------------ */

test("newestEntry picks the maximum date and the first entry on a tie", () => {
    const items = [item("a", 100), item("b", 300), item("c", 300), item("d", 200)];

    assert.deepEqual(newestEntry(items), { gid: "b", date: 300 });
    assert.equal(newestEntry([]), null);
    assert.equal(newestEntry([item("x", Number.NaN)]), null, "an unusable date cannot become a marker");
});

test("newestEntry falls back to the URL when a post has no gid", () => {
    assert.deepEqual(newestEntry([item("", 50, "https://example.com/post")]), {
        gid: "https://example.com/post",
        date: 50,
    });
});

/* ------------------------------------------------------------------ */
/* unreadGids                                                          */
/* ------------------------------------------------------------------ */

test("unreadGids reports nothing without a stored marker", () => {
    const items = [item("a", 300), item("b", 200)];

    assert.equal(unreadGids(items, null).size, 0, "no marker means no badge");
    assert.equal(unreadGids([], null).size, 0);
});

test("unreadGids marks every post above the stored gid, whatever the dates say", () => {
    const items = [item("a", 100), item("b", 100), item("c", 100), item("d", 100)];

    assert.deepEqual([...unreadGids(items, { gid: "c", date: 100 })], ["a", "b"]);
    assert.equal(unreadGids(items, { gid: "a", date: 100 }).size, 0, "a marker at the top has nothing above it");
});

test("unreadGids falls back to dates when the stored gid left the feed", () => {
    const items = [item("a", 300), item("b", 200), item("c", 100)];

    assert.deepEqual([...unreadGids(items, { gid: "gone", date: 200 })], ["a"]);
    assert.deepEqual([...unreadGids(items, { gid: "", date: 100 })], ["a", "b"], "an empty gid always uses dates");
});

test("unreadGids compares the same identity NewsRow keys by", () => {
    const items = [item("", 300, "https://example.com/new"), item("", 200, "https://example.com/old")];

    assert.deepEqual([...unreadGids(items, { gid: "https://example.com/old", date: 1 })], [
        "https://example.com/new",
    ]);
});

/* ------------------------------------------------------------------ */
/* markSeen                                                            */
/* ------------------------------------------------------------------ */

test("markSeen stores the newest post and ignores an empty list", () => {
    const items = [item("new", 900), item("old", 100)];

    assert.equal(markSeen(123, items), true);
    assert.deepEqual(loadSeen()["123"], { gid: "new", date: 900 });

    assert.equal(markSeen(123, []), false, "an empty list has nothing to mark");
    assert.deepEqual(loadSeen()["123"], { gid: "new", date: 900 }, "the refused call left the table alone");
});

test("markSeen rejects an invalid AppID", () => {
    const items = [item("a", 10)];

    for (const appid of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
        assert.equal(markSeen(appid, items), false, "AppID " + String(appid) + " is not a shortcut AppID");
    }
    assert.deepEqual(loadSeen(), {});
});

test("markSeen keeps the table at 500 entries by dropping the oldest", () => {
    const table = {};
    for (let appid = 1; appid <= 500; appid += 1) {
        table[String(appid)] = { gid: "g-" + appid, date: appid };
    }
    assert.equal(saveSeen(table), true);

    assert.equal(markSeen(501, [item("g-501", 501)]), true);

    const stored = loadSeen();
    assert.equal(Object.keys(stored).length, 500);
    assert.deepEqual(stored["501"], { gid: "g-501", date: 501 });
    assert.equal(stored["1"], undefined, "the oldest insertion made room");
});

test("the stored marker drives the badge for a shortcut", () => {
    const items = [item("a", 300), item("b", 200), item("c", 100)];

    assert.equal(markSeen(7, items), true);
    assert.equal(unreadGids(items, loadSeen()["7"]).size, 0, "the marked feed has no unread rows");

    const nextFeed = [item("new", 400), ...items];
    assert.deepEqual([...unreadGids(nextFeed, loadSeen()["7"])], ["new"]);
});

/* ------------------------------------------------------------------ */
/* storage behaviour                                                   */
/* ------------------------------------------------------------------ */

test("loadSeen ignores corrupt JSON", () => {
    localStorage.setItem(SEEN_KEY, "{not json");
    assert.deepEqual(loadSeen(), {});

    localStorage.setItem(SEEN_KEY, JSON.stringify({ "5": { gid: "x", date: 1 }, bad: {} }));
    assert.deepEqual(loadSeen(), { "5": { gid: "x", date: 1 } });
});

test("saveSeen writes only sanitized entries", () => {
    assert.equal(saveSeen({ "2": { gid: "ok", date: 3 }, x: { gid: "bad", date: 1 } }), true);

    assert.deepEqual(JSON.parse(localStorage.getItem(SEEN_KEY)), { "2": { gid: "ok", date: 3 } });
});

test("saveSeen answers false when storage refuses the write", () => {
    const previous = globalThis.localStorage;
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
    const warnings = [];
    const realWarn = console.warn;
    try {
        console.warn = (...args) => warnings.push(args.map(String).join(" "));
        globalThis.localStorage = {
            length: 0,
            key: () => null,
            getItem: (key) => previous.getItem(key),
            setItem: () => {
                throw new Error("quota exceeded");
            },
            removeItem: () => {},
            clear: () => {},
        };

        assert.equal(saveSeen({ "1": { gid: "a", date: 1 } }), false, "a refused write answers false");
        assert.equal(markSeen(1, [item("a", 1)]), false, "markSeen reports the same failure");
        assert.ok(warnings.some((line) => line.includes("localStorage")), "the failure is logged");
    } finally {
        console.warn = realWarn;
        if (descriptor) {
            Object.defineProperty(globalThis, "localStorage", descriptor);
        } else {
            globalThis.localStorage = previous;
        }
    }
});

test("loadSeen survives unreadable storage", () => {
    const previous = globalThis.localStorage;
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
    try {
        globalThis.localStorage = {
            length: 0,
            key: () => null,
            getItem: () => {
                throw new Error("denied");
            },
            setItem: () => {},
            removeItem: () => {},
            clear: () => {},
        };

        assert.deepEqual(loadSeen(), {}, "a throwing read degrades to an empty table");
    } finally {
        if (descriptor) {
            Object.defineProperty(globalThis, "localStorage", descriptor);
        } else {
            globalThis.localStorage = previous;
        }
    }
});
