/**
 * SteamDB patch notes, version records and the update watcher (0.9.1).
 *
 * Run with: node --test tests/rss.test.mjs    (Node 24+, type stripping)
 *
 * rss.ts and version.ts are pure, so they load with plain type stripping. The
 * version_* callables and the watcher go through the "@steambrew/client" stub,
 * where every backend answer is a setCallable() fake.
 */
import test from "node:test";
import assert from "node:assert/strict";

import * as rss from "../frontend/core/rss.ts";
import * as version from "../frontend/core/version.ts";
import * as versionWatch from "../frontend/core/version-watch.ts";
import { saveMapping } from "../frontend/core/store.ts";
import { resetAnnouncedUpdates, subscribeToUpdates } from "../frontend/core/unlocks.ts";
import { resetCallables, setCallable } from "./helpers/steambrew-stub.mjs";

/** One <item> in the exact shape SteamDB publishes. */
function item(buildId, title, pubDate, description) {
    return [
        "<item>",
        '  <guid isPermaLink="false">build#' + buildId + "</guid>",
        "  <title>" + title + "</title>",
        "  <link>https://steamdb.info/patchnotes/" + buildId + "/</link>",
        "  <pubDate>" + pubDate + "</pubDate>",
        "  <description>" + (description ?? "SteamDB Build " + buildId) + "</description>",
        "</item>",
    ].join("");
}

/** A trimmed-down copy of a real PatchnotesRSS answer. */
const FEED = [
    '<?xml version="1.0" encoding="utf-8"?>',
    '<rss version="2.0" xmlns:media="http://search.yahoo.com/mrss/">',
    "  <channel>",
    "    <title>SteamDB Patch Notes</title>",
    "    <link>https://steamdb.info/</link>",
    "    <item>",
    '      <guid isPermaLink="false">build#27045800</guid>',
    "      <title>Counter-Strike 2 update for 1 December 2026</title>",
    "      <link>https://steamdb.info/patchnotes/27045800/</link>",
    "      <pubDate>Tue, 01 Dec 2026 00:59:55 +0000</pubDate>",
    "      <description>SteamDB Build 27045800</description>",
    '      <media:thumbnail width="1200" height="630" url="https://cdn.example/header.jpg" />',
    "    </item>",
    "    <item>",
    '      <guid isPermaLink="false">build#27010000</guid>',
    "      <title>Game &amp; Soundtrack update &lt;beta&gt;</title>",
    "      <link>https://steamdb.info/patchnotes/27010000/?a=1&amp;b=2</link>",
    "      <pubDate>Mon, 30 Nov 2026 10:30:00 +0300</pubDate>",
    "      <description><![CDATA[SteamDB Build 27010000 &#39;quoted&#39;]]></description>",
    "    </item>",
    "  </channel>",
    "</rss>",
].join("\n");

/* ------------------------------------------------------------------ */
/* RSS parsing                                                         */
/* ------------------------------------------------------------------ */

test("parsePatchNotes reads the real SteamDB item shape", () => {
    const notes = rss.parsePatchNotes(FEED);
    assert.equal(notes.length, 2);
    const [first, second] = notes;

    assert.equal(first.buildId, "27045800");
    assert.equal(first.title, "Counter-Strike 2 update for 1 December 2026");
    assert.equal(first.url, "https://steamdb.info/patchnotes/27045800/");
    assert.equal(first.date, Date.UTC(2026, 11, 1, 0, 59, 55) / 1000);
    assert.equal(first.image, "https://cdn.example/header.jpg");
    assert.equal(first.summary, "SteamDB Build 27045800");

    assert.equal(second.buildId, "27010000");
    assert.equal(second.title, "Game & Soundtrack update <beta>", "entities are decoded");
    assert.equal(second.url, "https://steamdb.info/patchnotes/27010000/?a=1&b=2");
    assert.equal(second.date, Date.UTC(2026, 10, 30, 7, 30, 0) / 1000, "+0300 is honoured");
    assert.equal(second.summary, "SteamDB Build 27010000 'quoted'", "CDATA is unwrapped");
    assert.equal(second.image, "", "a missing thumbnail is empty, not a guess");
});

test("decodeEntities covers the named and numeric entities the feed uses", () => {
    assert.equal(rss.decodeEntities("&amp; &lt; &gt; &quot; &#39; &#x27;"), "& < > \" ' '");
    assert.equal(rss.decodeEntities("&amp;lt;"), "&lt;", "the ampersand is decoded last");
    assert.equal(rss.decodeEntities(""), "");
    assert.equal(rss.decodeEntities(undefined), "");
    assert.equal(rss.decodeEntities("&#xZZ;"), "&#xZZ;", "a broken entity stays as text");
    assert.equal(rss.decodeEntities("&#x1F600;"), "\u{1F600}", "astral code points survive");
});

test("the build number comes from the guid, or from the description", () => {
    const withoutGuid = FEED.replace(/\s*<guid[^>]*>[^<]*<\/guid>/g, "");
    assert.equal(rss.parsePatchNotes(withoutGuid)[0].buildId, "27045800");

    const bareGuid = FEED.replace("build#27045800", "27045800");
    assert.equal(rss.parsePatchNotes(bareGuid)[0].buildId, "27045800", "a bare numeric guid is a build too");

    const noBuild = item("", "No build here", "Tue, 01 Dec 2026 00:59:55 +0000", "just text");
    assert.equal(rss.parsePatchNotes(noBuild)[0].buildId, "");
});

test("parsePatchNotes never throws on a broken or empty feed", () => {
    for (const broken of ["", "   ", "<rss>", "<rss><channel><item><title>x", "not xml at all", "<item></item>"]) {
        assert.deepEqual(rss.parsePatchNotes(broken), [], "must stay empty: " + JSON.stringify(broken));
    }
    assert.deepEqual(rss.parsePatchNotes(undefined), []);
    assert.deepEqual(rss.parsePatchNotes(null), []);
});

test("parsePatchNotes honours the limit and sorts newest first", () => {
    assert.equal(rss.parsePatchNotes(FEED, 1).length, 1);
    assert.equal(rss.parsePatchNotes(FEED, 0).length, 0);
    assert.equal(rss.parsePatchNotes(FEED, -3).length, 0);
    assert.equal(rss.parsePatchNotes(FEED, 99).length, 2);

    const reversed = [
        "<rss><channel>",
        item("100", "older", "Mon, 30 Nov 2026 10:30:00 +0000"),
        item("200", "newer", "Tue, 01 Dec 2026 10:30:00 +0000"),
        "</channel></rss>",
    ].join("");
    assert.deepEqual(
        rss.parsePatchNotes(reversed).map((note) => note.buildId),
        ["200", "100"],
        "a reordered feed still lists the newest build first",
    );
});

test("parseRfc822 turns the feed date into Unix seconds, 0 when unreadable", () => {
    assert.equal(rss.parseRfc822("Tue, 01 Dec 2026 00:59:55 +0000"), Date.UTC(2026, 11, 1, 0, 59, 55) / 1000);
    assert.equal(rss.parseRfc822("Tue, 01 Dec 2026 00:59:55 GMT"), Date.UTC(2026, 11, 1, 0, 59, 55) / 1000);
    assert.equal(rss.parseRfc822("1 Dec 2026 00:59:55 -0500"), Date.UTC(2026, 11, 1, 5, 59, 55) / 1000);
    assert.equal(rss.parseRfc822(""), 0);
    assert.equal(rss.parseRfc822(undefined), 0);
    assert.equal(rss.parseRfc822("not a date"), 0);
    assert.equal(rss.parseRfc822("Tue, 32 Dec 2026 00:59:55 +0000"), 0, "an impossible day is 0");
    assert.equal(rss.parseRfc822("Tue, 01 Xxx 2026 00:59:55 +0000"), 0, "an unknown month is 0");
});

test("patchNoteToNewsItem produces a renderable news item", () => {
    const [first] = rss.parsePatchNotes(FEED);
    const newsItem = rss.patchNoteToNewsItem(first);
    assert.equal(newsItem.gid, "build#27045800");
    assert.equal(newsItem.feedname, "steamdb");
    assert.equal(newsItem.feedlabel, "SteamDB");
    assert.equal(newsItem.title, first.title);
    assert.equal(newsItem.url, first.url);
    assert.equal(newsItem.date, first.date);
    assert.equal(newsItem.contents, first.summary);

    const noBuild = rss.patchNoteToNewsItem({
        buildId: "",
        title: "title",
        url: "https://steamdb.info/x/",
        date: 0,
        image: "",
        summary: "",
    });
    assert.ok(noBuild.gid.startsWith("steamdb:"), "an entry without a build still gets a unique gid");
});

/* ------------------------------------------------------------------ */
/* Version comparison                                                  */
/* ------------------------------------------------------------------ */

test("compareBuildIds compares numbers, not strings", () => {
    assert.equal(version.compareBuildIds("9999", "10000"), -1, "string compare would get this wrong");
    assert.equal(version.compareBuildIds("10000", "9999"), 1);
    assert.equal(version.compareBuildIds("27045800", "27045800"), 0);
    assert.equal(version.compareBuildIds("build 123", "123"), 0, "a decorated id compares by its digits");
    assert.equal(version.compareBuildIds("00123", "123"), 0, "leading zeros do not matter");
    assert.equal(version.compareBuildIds("", "1"), -1);
    assert.equal(version.compareBuildIds("1", ""), 1);
    assert.equal(version.compareBuildIds("", ""), 0);
});

test("versionState keeps unknown, manual, current and update apart", () => {
    const record = (buildId) => ({ appid: 1, label: "", buildId, checkedAt: 0, notifiedBuild: "" });

    assert.equal(version.versionState(null, "27045800"), "unknown", "nothing saved is unknown");
    assert.equal(version.versionState(undefined, ""), "unknown");
    assert.equal(version.versionState(record("27045800"), ""), "manual", "no latest build means manual");
    assert.equal(version.versionState(record(""), "27045800"), "current", "no saved build means the latest one");
    assert.equal(version.versionState(record("27045800"), "27045800"), "current");
    assert.equal(version.versionState(record("27045900"), "27045800"), "current", "a newer saved build is not an update");
    assert.equal(version.versionState(record("27045700"), "27045800"), "update");
    assert.notEqual(version.versionState(null, ""), "current", "unknown is never current");
});

test("formatVersionLabel prefers the label and falls back to the build", () => {
    assert.equal(version.formatVersionLabel({ appid: 1, label: "1.2.3", buildId: "27045800", checkedAt: 0, notifiedBuild: "" }), "1.2.3");
    assert.equal(version.formatVersionLabel({ appid: 1, label: "  ", buildId: "27045800", checkedAt: 0, notifiedBuild: "" }), "build 27045800");
    assert.equal(version.formatVersionLabel({ appid: 1, label: "", buildId: "", checkedAt: 0, notifiedBuild: "" }), "");
    assert.equal(version.formatVersionLabel(null), "");
});

test("latestBuildOf picks the numerically newest build", () => {
    const notes = [
        { buildId: "9999", title: "", url: "", date: 1, image: "", summary: "" },
        { buildId: "10000", title: "", url: "", date: 0, image: "", summary: "" },
        { buildId: "", title: "no build", url: "", date: 99, image: "", summary: "" },
    ];
    assert.equal(version.latestBuildOf(notes).buildId, "10000");
    assert.equal(version.latestBuildOf([]), null);
    assert.equal(version.latestBuildOf([{ buildId: "", title: "", url: "", date: 1, image: "", summary: "" }]), null);
});

/* ------------------------------------------------------------------ */
/* version_* callables                                                 */
/* ------------------------------------------------------------------ */

test("version_get, version_list and version_set normalise the backend answers", async () => {
    resetCallables();
    let seen = null;
    setCallable("version_get", (args) => {
        seen = JSON.parse(args.payload);
        return JSON.stringify({
            ok: true,
            appid: 480,
            label: "1.2.3",
            buildId: "27045800",
            checkedAt: 1700000000,
            notifiedBuild: "27045800",
        });
    });
    const record = await versionWatch.readVersion(480);
    assert.deepEqual(seen, { appid: 480 }, "the callable takes a JSON payload string");
    assert.equal(record.label, "1.2.3");
    assert.equal(record.buildId, "27045800");
    assert.equal(record.checkedAt, 1700000000);
    assert.equal(record.notifiedBuild, "27045800");

    setCallable("version_get", () => JSON.stringify({ ok: false, reason: "invalid-appid" }));
    assert.equal(await versionWatch.readVersion(480), null);

    resetCallables();
    assert.equal(await versionWatch.readVersion(480), null, "a missing backend is null, not a fake record");

    setCallable("version_list", () =>
        JSON.stringify({
            ok: true,
            versions: [
                { appid: 480, label: "1", buildId: "10", checkedAt: 5, notifiedBuild: "" },
                { appid: 0, label: "bad" },
                { appid: 570, label: "", buildId: "20" },
            ],
        }),
    );
    const list = await versionWatch.readVersionList();
    assert.equal(list.length, 2, "a row without an AppID is dropped");
    assert.equal(list[1].appid, 570);
    assert.equal(list[1].label, "");

    setCallable("version_set", (args) => {
        seen = JSON.parse(args.payload);
        return JSON.stringify({ ok: true, ...seen });
    });
    assert.equal(await versionWatch.saveVersion(480, { label: "2.0", buildId: "27046000" }), true);
    assert.deepEqual(seen, { appid: 480, label: "2.0", buildId: "27046000" });

    setCallable("version_set", () => JSON.stringify({ ok: false, reason: "write-failed" }));
    assert.equal(await versionWatch.saveVersion(480, { label: "3" }), false);
});

test("checkForUpdates finds only a build newer than the saved and the announced one", async () => {
    resetCallables();
    saveMapping({ "480": { appid: 480, steamAppId: 730, name: "CS2", source: "manual", confirmed: true } });

    setCallable("version_list", () =>
        JSON.stringify({
            ok: true,
            versions: [{ appid: 480, label: "1.0", buildId: "27000000", checkedAt: 1, notifiedBuild: "" }],
        }),
    );
    setCallable("api_get", (args) => {
        assert.match(args.url, /^https:\/\/steamdb\.info\/api\/PatchnotesRSS\/\?appid=730$/);
        return JSON.stringify({ ok: true, status: 200, body: FEED });
    });

    const updates = await versionWatch.checkForUpdates();
    assert.equal(updates.length, 1);
    assert.equal(updates[0].appid, 480);
    assert.equal(updates[0].steamAppId, 730);
    assert.equal(updates[0].buildId, "27045800");
    assert.match(updates[0].gameName, /480/, "the test library has no display name");

    // The same build was already announced: nothing new.
    setCallable("version_list", () =>
        JSON.stringify({
            ok: true,
            versions: [{ appid: 480, label: "1.0", buildId: "27000000", checkedAt: 1, notifiedBuild: "27045800" }],
        }),
    );
    assert.deepEqual(await versionWatch.checkForUpdates(), []);

    // The saved version already is the newest build.
    setCallable("version_list", () =>
        JSON.stringify({
            ok: true,
            versions: [{ appid: 480, label: "1.0", buildId: "27045800", checkedAt: 1, notifiedBuild: "" }],
        }),
    );
    assert.deepEqual(await versionWatch.checkForUpdates(), []);
});

test("the watcher announces once and remembers only what it announced", async () => {
    resetCallables();
    resetAnnouncedUpdates();
    saveMapping({ "480": { appid: 480, steamAppId: 730, name: "CS2", source: "manual", confirmed: true } });

    const heard = [];
    const stop = subscribeToUpdates((event) => heard.push(event));
    let notified = null;
    setCallable("version_list", () =>
        JSON.stringify({
            ok: true,
            versions: [{ appid: 480, label: "1.0", buildId: "27000000", checkedAt: 1, notifiedBuild: "" }],
        }),
    );
    setCallable("api_get", () => JSON.stringify({ ok: true, status: 200, body: FEED }));
    setCallable("version_set", (args) => {
        notified = JSON.parse(args.payload);
        return JSON.stringify({ ok: true });
    });

    assert.equal(await versionWatch.runVersionCheckOnce(), 1);
    assert.equal(heard.length, 1);
    assert.equal(heard[0].buildId, "27045800");
    assert.equal(notified.appid, 480);
    assert.equal(notified.notifiedBuild, "27045800");
    assert.equal(typeof notified.checkedAt, "number");

    // The same session must not repeat the toast, even when the record still says "".
    assert.equal(await versionWatch.runVersionCheckOnce(), 0);
    assert.equal(heard.length, 1);

    // Nobody listening (the toast host is not mounted yet): the record stays
    // untouched so the next pass can still tell the player.
    stop();
    resetAnnouncedUpdates();
    notified = null;
    assert.equal(await versionWatch.runVersionCheckOnce(), 0);
    assert.equal(notified, null, "an unheard build must not be marked as announced");
});

test("checkForUpdates skips records without a build, a mapping or a working feed", async () => {
    resetCallables();
    let calls = 0;
    setCallable("api_get", () => {
        calls += 1;
        return JSON.stringify({ ok: true, status: 200, body: FEED });
    });
    setCallable("version_set", () => JSON.stringify({ ok: true }));

    // No saved build: nothing to compare, no request at all.
    saveMapping({ "480": { appid: 480, steamAppId: 730, name: "CS2", source: "manual", confirmed: true } });
    setCallable("version_list", () =>
        JSON.stringify({
            ok: true,
            versions: [{ appid: 480, label: "1.0", buildId: "", checkedAt: 1, notifiedBuild: "" }],
        }),
    );
    assert.deepEqual(await versionWatch.checkForUpdates(), []);
    assert.equal(calls, 0);

    // A saved build but no Steam match: still no request.
    saveMapping({});
    setCallable("version_list", () =>
        JSON.stringify({
            ok: true,
            versions: [{ appid: 480, label: "1.0", buildId: "27000000", checkedAt: 1, notifiedBuild: "" }],
        }),
    );
    assert.deepEqual(await versionWatch.checkForUpdates(), []);
    assert.equal(calls, 0);

    // A feed that refuses (403) must not invent an update.
    saveMapping({ "480": { appid: 480, steamAppId: 730, name: "CS2", source: "manual", confirmed: true } });
    setCallable("api_get", () => JSON.stringify({ ok: false, status: 403, body: "", error: "forbidden" }));
    assert.deepEqual(await versionWatch.checkForUpdates(), []);

    resetCallables();
    assert.deepEqual(await versionWatch.checkForUpdates(), [], "a missing backend is an empty check");
});
