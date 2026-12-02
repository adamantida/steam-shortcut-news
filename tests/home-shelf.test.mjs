/**
 * Behaviour tests for the home shelf core (frontend/core/home.ts) and the
 * route pathname helper (frontend/core/router.ts).
 *
 * Run with: node --import ./tests/helpers/register.mjs --test tests/home-shelf.test.mjs
 *
 * findHomeContent runs against tests/helpers/fake-dom.mjs, a dependency-free
 * stand-in for the parts of the browser DOM the placement helpers read.
 */
import test from "node:test";
import assert from "node:assert/strict";

import { findHomeContent, isHomeRoute, pickShelfItems } from "../frontend/core/home.ts";
import { currentAppId, currentPathname } from "../frontend/core/router.ts";
import { createDocument, element, installDomGlobals } from "./helpers/fake-dom.mjs";

/** A shelf entry with the fields the selector reads; the rest of NewsItem is filler. */
function entry(appid, date, title = "post") {
    return {
        appid,
        name: "Game " + appid,
        item: {
            gid: appid + "-" + date,
            title,
            url: "https://store.steampowered.com/news/app/" + appid,
            contents: "",
            date,
            feedname: "",
            feedlabel: "",
        },
    };
}

function ids(entries) {
    return entries.map((item) => item.appid);
}

/* ------------------------------------------------------------------ */
/* isHomeRoute                                                         */
/* ------------------------------------------------------------------ */

test("the home routes are the root and the library home", () => {
    assert.equal(isHomeRoute("/"), true);
    assert.equal(isHomeRoute("/library/home"), true);
    assert.equal(isHomeRoute("/library/home/"), true);
});

test("game pages and other plugin pages are not home", () => {
    assert.equal(isHomeRoute("/library/app/730"), false);
    assert.equal(isHomeRoute("/library/app/730/stats"), false);
    assert.equal(isHomeRoute("/shortcut-news"), false);
    assert.equal(isHomeRoute(""), false);
});

test("only the exact home path counts", () => {
    assert.equal(isHomeRoute("/library/home/730"), false);
    assert.equal(isHomeRoute("/library/home?tab=1"), false);
    assert.equal(isHomeRoute("/Library/Home"), false);
});

/* ------------------------------------------------------------------ */
/* pickShelfItems                                                      */
/* ------------------------------------------------------------------ */

test("one shelf entry per appid, newest post wins", () => {
    const picked = pickShelfItems([
        entry(10, 100, "old"),
        entry(20, 300),
        entry(10, 200, "new"),
    ], 10);

    assert.deepEqual(ids(picked), [20, 10]);
    assert.equal(picked[1].item.title, "new", "the newest post of the appid is the shelf entry");
    assert.equal(picked[1].item.date, 200);
});

test("an older duplicate never replaces a newer entry", () => {
    const picked = pickShelfItems([
        entry(10, 500, "newest"),
        entry(10, 100, "stale"),
    ], 10);

    assert.deepEqual(ids(picked), [10]);
    assert.equal(picked[0].item.title, "newest");
});

test("entries are sorted newest first across appids", () => {
    const picked = pickShelfItems([
        entry(1, 50),
        entry(2, 500),
        entry(3, 100),
    ], 10);

    assert.deepEqual(ids(picked), [2, 3, 1]);
    assert.deepEqual(picked.map((item) => item.item.date), [500, 100, 50]);
});

test("limit cuts the newest entries and keeps the order", () => {
    const picked = pickShelfItems([
        entry(1, 50),
        entry(2, 500),
        entry(3, 100),
    ], 2);

    assert.deepEqual(ids(picked), [2, 3]);
});

test("a limit beyond the unique count keeps every game", () => {
    const picked = pickShelfItems([entry(1, 50), entry(2, 500), entry(1, 400)], 10);
    assert.deepEqual(ids(picked), [2, 1]);
});

test("an empty shelf, an empty limit and a negative limit are empty", () => {
    assert.deepEqual(pickShelfItems([], 5), []);
    assert.deepEqual(pickShelfItems([entry(1, 1)], 0), []);
    assert.deepEqual(pickShelfItems([entry(1, 1)], -3), []);
});

test("pickShelfItems leaves its input untouched", () => {
    const input = [entry(1, 50), entry(2, 500)];
    const before = input.map((item) => item.appid);
    pickShelfItems(input, 1);
    assert.deepEqual(input.map((item) => item.appid), before);
});

/* ------------------------------------------------------------------ */
/* findHomeContent                                                     */
/* ------------------------------------------------------------------ */

test("findHomeContent picks the tall scrollable home column", () => {
    const restore = installDomGlobals();
    try {
        const doc = createDocument({ width: 1600, height: 900 });
        const column = element("div", {
            id: "home-column",
            rect: { left: 0, top: 0, width: 1200, height: 800 },
            scrollHeight: 2400,
            clientHeight: 800,
            children: [element("div", { id: "shelf" })],
        });
        // A much taller scroll height but only a quarter of the window: a sidebar, not the home column.
        const decoy = element("div", {
            id: "narrow-decoy",
            rect: { left: 0, top: 0, width: 400, height: 800 },
            scrollHeight: 9000,
            clientHeight: 800,
            children: [element("div")],
        });
        doc.body.appendChild(decoy);
        doc.body.appendChild(column);

        assert.equal(findHomeContent(doc), column);
    } finally {
        restore();
    }
});

test("findHomeContent returns null on a narrow viewport", () => {
    const restore = installDomGlobals();
    try {
        const doc = createDocument({ width: 600, height: 800 });
        // 300 px is below 55% of this 600 px window: the box does not span the page.
        doc.body.appendChild(element("div", {
            rect: { left: 0, top: 0, width: 300, height: 700 },
            scrollHeight: 2000,
            clientHeight: 700,
            children: [element("div")],
        }));

        assert.equal(findHomeContent(doc), null);
    } finally {
        restore();
    }
});

test("findHomeContent needs a document and a live viewport", () => {
    const restore = installDomGlobals();
    try {
        assert.equal(findHomeContent(null), null);

        const noView = createDocument();
        noView.defaultView = null;
        assert.equal(findHomeContent(noView), null);

        const zeroWidth = createDocument({ width: 0, height: 900 });
        assert.equal(findHomeContent(zeroWidth), null);
    } finally {
        restore();
    }
});

/* ------------------------------------------------------------------ */
/* currentPathname / currentAppId                                      */
/* ------------------------------------------------------------------ */

/** Run with a fake MainWindowBrowserManager, then restore whatever was there. */
function withBrowserManager(manager, run) {
    const holder = globalThis.window;
    const had = Object.prototype.hasOwnProperty.call(holder, "MainWindowBrowserManager");
    const previous = holder.MainWindowBrowserManager;
    try {
        if (manager === undefined) {
            delete holder.MainWindowBrowserManager;
        } else {
            holder.MainWindowBrowserManager = manager;
        }
        return run();
    } finally {
        if (had) {
            holder.MainWindowBrowserManager = previous;
        } else {
            delete holder.MainWindowBrowserManager;
        }
    }
}

test("currentPathname answers the open route", () => {
    withBrowserManager({ m_lastLocation: { pathname: "/library/home" } }, () => {
        assert.equal(currentPathname(), "/library/home");
    });
    withBrowserManager({ m_lastLocation: { pathname: "/library/app/730/stats" } }, () => {
        assert.equal(currentPathname(), "/library/app/730/stats");
    });
});

test("currentPathname answers an empty string when the client exposes nothing", () => {
    withBrowserManager(undefined, () => {
        assert.equal(currentPathname(), "");
    });
    withBrowserManager({}, () => {
        assert.equal(currentPathname(), "");
    });
    withBrowserManager({ m_lastLocation: {} }, () => {
        assert.equal(currentPathname(), "");
    });
    withBrowserManager({ m_lastLocation: { pathname: 42 } }, () => {
        assert.equal(currentPathname(), "", "a non-string pathname is not a route");
    });
});

test("currentAppId keeps reading the game page route", () => {
    withBrowserManager({ m_lastLocation: { pathname: "/library/app/730" } }, () => {
        assert.equal(currentAppId(), 730);
    });
    withBrowserManager({ m_lastLocation: { pathname: "/library/home" } }, () => {
        assert.equal(currentAppId(), null);
    });
    withBrowserManager(undefined, () => {
        assert.equal(currentAppId(), null);
    });
});
