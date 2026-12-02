/**
 * Behaviour tests for the placeholder and right-column placement helpers (#97).
 *
 * Run with: node --import ./tests/helpers/register.mjs --test tests/dom.test.mjs
 *
 * The helpers are imported directly (Node type stripping) and get a small fake
 * DOM from ./helpers/fake-dom.mjs. Assertions stay on the plugin's own contract:
 * attributes, injected style, and returned anchors. No Steam hashed class names
 * are asserted anywhere.
 */

import test from "node:test";
import assert from "node:assert/strict";

import { createDocument, element, installDomGlobals } from "./helpers/fake-dom.mjs";
import {
    HOST_ATTRIBUTE,
    HOST_STYLE_ID,
    findPlaceholder,
    isPlaceholderCandidate,
    markPlaceholder,
    restorePlaceholders,
    unmarkPlaceholder,
} from "../frontend/core/dom.ts";
import { findRightColumnAnchor } from "../frontend/core/steam-layout.ts";

const DASHED = "1px dashed rgba(255, 255, 255, 0.2)";

/** Install the DOM globals a test needs and restore them when it ends. */
function withDomGlobals(t) {
    t.after(installDomGlobals());
}

/** A plausible placeholder box; options override the default 300x120 geometry. */
function placeholder(options = {}) {
    const { computed = {}, rect = {}, ...rest } = options;
    return element("div", {
        ...rest,
        computed: { borderStyle: DASHED, ...computed },
        rect: { left: 40, top: 120, width: 300, height: 120, ...rect },
    });
}

/** A right column with one RightColumnSection inside a section wrapper. */
function rightColumnSection(doc, { width = 360 } = {}) {
    const column = element("div", { rect: { left: 1000, top: 0, width: 600, height: 800 } });
    const before = element("div", { rect: { left: 1000, top: 100, width: 600, height: 500 } });
    const section = element("div", {
        className: "RightColumnSection",
        rect: { left: 1000, top: 120, width, height: 300 },
    });
    before.appendChild(section);
    column.appendChild(before);
    doc.body.appendChild(column);
    return { column, before, section };
}

/* ------------------------------------------------------------------ */
/* isPlaceholderCandidate                                              */
/* ------------------------------------------------------------------ */

test("isPlaceholderCandidate accepts a dashed 300x120 box", () => {
    const base = {
        width: 300,
        height: 120,
        borderStyle: "1px dashed rgb(255, 255, 255)",
        display: "block",
        visibility: "visible",
        textLength: 0,
        fixed: false,
    };
    assert.equal(isPlaceholderCandidate(base), true);
    assert.equal(isPlaceholderCandidate({ ...base, borderStyle: "Dashed" }), true, "border style is case-insensitive");
});

test("isPlaceholderCandidate rejects fixed, narrow, hidden and text-heavy boxes", () => {
    const base = {
        width: 300,
        height: 120,
        borderStyle: "1px dashed rgb(255, 255, 255)",
        display: "block",
        visibility: "visible",
        textLength: 0,
        fixed: false,
    };
    assert.equal(isPlaceholderCandidate({ ...base, fixed: true }), false, "a fixed overlay is not the page placeholder");
    assert.equal(isPlaceholderCandidate({ ...base, width: 200 }), false, "too narrow");
    assert.equal(isPlaceholderCandidate({ ...base, height: 40 }), false, "too short");
    assert.equal(isPlaceholderCandidate({ ...base, display: "none" }), false, "display:none");
    assert.equal(isPlaceholderCandidate({ ...base, visibility: "hidden" }), false, "visibility:hidden");
    assert.equal(isPlaceholderCandidate({ ...base, textLength: 600 }), false, "a real page block, not the placeholder");
});

/* ------------------------------------------------------------------ */
/* findPlaceholder                                                     */
/* ------------------------------------------------------------------ */

test("findPlaceholder picks the largest dashed box and ignores a smaller one", (t) => {
    withDomGlobals(t);
    const doc = createDocument();
    const small = placeholder({ rect: { width: 260, height: 80 } });
    const large = placeholder({ rect: { width: 420, height: 200 } });
    const solid = element("div", { rect: { width: 800, height: 300 }, computed: { borderStyle: "1px solid" } });
    doc.body.appendChild(small);
    doc.body.appendChild(large);
    doc.body.appendChild(solid);

    assert.equal(findPlaceholder(doc), large);
});

test("findPlaceholder prefers an element already marked as the host", (t) => {
    withDomGlobals(t);
    const doc = createDocument();
    const marked = placeholder({ rect: { width: 260, height: 80 } });
    const larger = placeholder({ rect: { width: 600, height: 300 } });
    doc.body.appendChild(marked);
    doc.body.appendChild(larger);
    markPlaceholder(marked);

    assert.equal(findPlaceholder(doc), marked, "the marked host wins over a larger candidate");
});

test("findPlaceholder returns null when nothing matches", (t) => {
    withDomGlobals(t);
    const doc = createDocument();
    doc.body.appendChild(element("div", { rect: { width: 800, height: 400 }, computed: { borderStyle: "1px solid" } }));
    doc.body.appendChild(element("div", { rect: { width: 100, height: 40 }, computed: { borderStyle: "1px dashed" } }));

    assert.equal(findPlaceholder(doc), null);
});

test("a clean placeholder scan is cached until unmarkPlaceholder dirties it", (t) => {
    withDomGlobals(t);
    const doc = createDocument();
    const first = placeholder({ rect: { width: 300, height: 120 } });
    doc.body.appendChild(first);
    assert.equal(findPlaceholder(doc), first, "the first scan finds the box");

    const second = placeholder({ rect: { width: 520, height: 320 } });
    doc.body.appendChild(second);
    assert.equal(findPlaceholder(doc), null, "a clean scan is reused instead of measuring every div again");

    unmarkPlaceholder(first);
    assert.equal(findPlaceholder(doc), second, "unmarkPlaceholder asks for a fresh scan");
});

test("restorePlaceholders dirties the scan so a newly added box is found", (t) => {
    withDomGlobals(t);
    const doc = createDocument();
    const first = placeholder({ rect: { width: 300, height: 120 } });
    doc.body.appendChild(first);
    assert.equal(findPlaceholder(doc), first);

    const second = placeholder({ rect: { width: 520, height: 320 } });
    doc.body.appendChild(second);
    assert.equal(findPlaceholder(doc), null, "still the cached clean scan");

    restorePlaceholders(doc);
    assert.equal(findPlaceholder(doc), second, "restorePlaceholders forces a fresh scan");
});

/* ------------------------------------------------------------------ */
/* markPlaceholder / unmarkPlaceholder / restorePlaceholders           */
/* ------------------------------------------------------------------ */

test("markPlaceholder sets the host attribute and injects exactly one shared style", () => {
    const doc = createDocument();
    const box = placeholder();
    doc.body.appendChild(box);

    markPlaceholder(box);
    assert.equal(box.getAttribute(HOST_ATTRIBUTE), "");

    const styles = doc.head.children.filter((child) => child.tagName === "STYLE");
    assert.equal(styles.length, 1, "one style element in the head");
    assert.equal(styles[0].id, HOST_STYLE_ID);
    assert.match(styles[0].textContent, /data-shortcut-news-host/, "the style targets the host attribute");

    markPlaceholder(box);
    assert.equal(doc.head.children.filter((child) => child.tagName === "STYLE").length, 1, "marking twice keeps one style");
});

test("unmarkPlaceholder drops the attribute and the style once no marked node remains", () => {
    const doc = createDocument();
    const first = placeholder();
    const second = placeholder({ rect: { left: 500 } });
    doc.body.appendChild(first);
    doc.body.appendChild(second);

    markPlaceholder(first);
    markPlaceholder(second);
    assert.equal(doc.querySelectorAll("[" + HOST_ATTRIBUTE + "]").length, 2);

    unmarkPlaceholder(first);
    assert.equal(first.hasAttribute(HOST_ATTRIBUTE), false);
    assert.ok(doc.getElementById(HOST_STYLE_ID), "the second marked box still needs the style");

    unmarkPlaceholder(second);
    assert.equal(second.hasAttribute(HOST_ATTRIBUTE), false);
    assert.equal(doc.getElementById(HOST_STYLE_ID), null, "the style goes away with the last mark");

    assert.doesNotThrow(() => unmarkPlaceholder(null));
    assert.doesNotThrow(() => unmarkPlaceholder(undefined));
});

test("restorePlaceholders removes every mark and the style element", () => {
    const doc = createDocument();
    const boxes = [placeholder(), placeholder({ rect: { left: 600 } })];
    for (const box of boxes) {
        doc.body.appendChild(box);
        markPlaceholder(box);
    }
    assert.equal(doc.querySelectorAll("[" + HOST_ATTRIBUTE + "]").length, 2);

    restorePlaceholders(doc);
    assert.equal(doc.querySelectorAll("[" + HOST_ATTRIBUTE + "]").length, 0);
    assert.equal(doc.getElementById(HOST_STYLE_ID), null);
    assert.doesNotThrow(() => restorePlaceholders(null));
});

/* ------------------------------------------------------------------ */
/* findRightColumnAnchor                                               */
/* ------------------------------------------------------------------ */

test("findRightColumnAnchor returns the RightColumnSection parent and insert point", (t) => {
    withDomGlobals(t);
    const doc = createDocument({ width: 1600, height: 900 });
    const { column, before } = rightColumnSection(doc);

    const anchor = findRightColumnAnchor(doc, "RightColumnSection");
    assert.ok(anchor, "a visible right column is found");
    assert.equal(anchor.parent, column);
    assert.equal(anchor.before, before);
});

test("findRightColumnAnchor ignores a narrow RightColumnSection", (t) => {
    withDomGlobals(t);
    const doc = createDocument({ width: 1600, height: 900 });
    rightColumnSection(doc, { width: 120 });

    assert.equal(findRightColumnAnchor(doc, "RightColumnSection"), null);
});

test("findRightColumnAnchor falls back to a NOTES heading inside a right-side column", (t) => {
    withDomGlobals(t);
    for (const headingText of ["NOTES", "ЗАМЕТКИ"]) {
        const doc = createDocument({ width: 1600, height: 900 });
        const column = element("div", { rect: { left: 1000, top: 0, width: 600, height: 800 } });
        const section = element("div", { rect: { left: 1000, top: 200, width: 320, height: 300 } });
        section.appendChild(element("div", { text: headingText, rect: { left: 1010, top: 210, width: 120, height: 24 } }));
        column.appendChild(section);
        doc.body.appendChild(column);

        const anchor = findRightColumnAnchor(doc);
        assert.ok(anchor, headingText + " heading is a fallback anchor");
        assert.equal(anchor.parent, column);
        assert.equal(anchor.before, section);
    }
});

test("findRightColumnAnchor returns null for a zero-width viewport", (t) => {
    withDomGlobals(t);
    const doc = createDocument({ width: 0, height: 900 });
    rightColumnSection(doc);

    assert.equal(findRightColumnAnchor(doc, "RightColumnSection"), null);
    assert.equal(findRightColumnAnchor(doc), null);
});
