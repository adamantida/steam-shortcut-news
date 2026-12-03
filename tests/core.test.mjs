/**
 * Behaviour tests for the pure frontend core (0.2.0).
 *
 * Run with: node --test tests/core.test.mjs    (Node 24+, type stripping)
 *
 * frontend/core has no Steam globals, so the TypeScript modules are imported directly
 * and no build step is needed. Modules that other agents are still moving (store,
 * achievements-model, dom) load lazily: a broken import fails only its own group and
 * prints the real error instead of collapsing the whole file.
 */

import test from "node:test";
import assert from "node:assert/strict";

import * as steam from "../frontend/core/steam.ts";
import * as errors from "../frontend/core/errors.ts";
import * as jsonHelpers from "../frontend/core/json.ts";
import { resetCallables, setCallable } from "./helpers/steambrew-stub.mjs";

async function load(specifier) {
    try {
        return await import(specifier);
    } catch (error) {
        return { loadError: error };
    }
}

const store = await load("../frontend/core/store.ts");
const model = await load("../frontend/core/achievements-model.ts");
const dom = await load("../frontend/core/dom.ts");
const unlocks = await load("../frontend/core/unlocks.ts");
const emulatorSchema = await load("../frontend/core/emulator-schema.ts");
const overlay = await load("../frontend/core/overlay.ts");
const layout = await load("../frontend/core/steam-layout.ts");
const cardUpdatesModule = await load("../frontend/core/card-updates.ts");
const newsGroupModule = await load("../frontend/core/news-group.ts");
const versionModule = await load("../frontend/core/version.ts");

// Runtime modules: the loader maps their extensionless imports and the Steam aliases.
const api = await load("../frontend/core/api.ts");
const resolver = await load("../frontend/core/resolve.ts");
const contextModule = await load("../frontend/core/context.ts");
const libraryModule = await load("../frontend/core/library.ts");
const useStoreModule = await load("../frontend/core/use-store.ts");
const pluginData = await load("../frontend/core/plugin-data.ts");
const versionWatch = await load("../frontend/core/version-watch.ts");

/** Assert a module loaded and exports a function, then return it. */
function exported(module, name) {
    if (module.loadError) {
        assert.fail("cannot import module: " + String(module.loadError.message));
    }
    assert.equal(typeof module[name], "function", "module must export " + name + "()");
    return module[name];
}

/* ------------------------------------------------------------------ */
/* normalizeName                                                       */
/* ------------------------------------------------------------------ */

test("normalizeName keeps Cyrillic and drops diacritics", () => {
    assert.equal(steam.normalizeName("Игра"), "игра");
    assert.equal(steam.normalizeName("Ведьмак 3"), "ведьмак 3");
    assert.equal(steam.normalizeName("Pokémon"), "pokemon");
    assert.equal(steam.normalizeName("Édition"), "edition");
    assert.equal(steam.normalizeName("Ёж"), "еж");
});

test("normalizeName turns multi-letter sequel numerals into arabic numbers", () => {
    assert.equal(steam.normalizeName("Final Fantasy XIV"), "final fantasy 14");
    assert.equal(steam.normalizeName("Kingdom Come: Deliverance II"), "kingdom come deliverance 2");
    assert.equal(steam.normalizeName("Civilization VI"), "civilization 6");
    assert.equal(steam.normalizeName("Grand Theft Auto IV"), "grand theft auto 4");
    assert.equal(steam.normalizeName("Mega Man 11"), "mega man 11");
});

test("normalizeName leaves single-letter roman tokens alone", () => {
    // "Mega Man X" is the X entry, not the tenth Mega Man (issue #7).
    assert.equal(steam.normalizeName("Mega Man X"), "mega man x");
    assert.equal(steam.normalizeName("Civilization V"), "civilization v");
    assert.equal(steam.normalizeName("Mega Man X4"), "mega man x4");
    assert.notEqual(steam.normalizeName("Mega Man X"), steam.normalizeName("Mega Man 10"));
});

test("normalizeAchievementIcon rewrites the legacy Steam CDN", () => {
    const legacy = "https://steamcdn-a.akamaihd.net/steamcommunity/public/images/apps/3204330/abc.jpg";
    assert.equal(
        steam.normalizeAchievementIcon(legacy),
        "https://shared.fastly.steamstatic.com/community_assets/images/apps/3204330/abc.jpg",
    );
    assert.equal(
        steam.normalizeAchievementIcon("https://cdn.akamai.steamstatic.com/steamcommunity/public/images/apps/440/x.jpg?v=2"),
        "https://shared.fastly.steamstatic.com/community_assets/images/apps/440/x.jpg?v=2",
    );
    assert.equal(
        steam.normalizeAchievementIcon("http://shared.fastly.steamstatic.com/community_assets/images/apps/1/a.jpg"),
        "https://shared.fastly.steamstatic.com/community_assets/images/apps/1/a.jpg",
    );
    assert.equal(steam.normalizeAchievementIcon(""), "");
    assert.equal(steam.normalizeAchievementIcon("https://example.com/icon.png"), "https://example.com/icon.png");
});

test("normalizeName keeps the leading article and strips decorations", () => {
    assert.equal(steam.normalizeName("I Am Alive"), "i am alive");
    assert.equal(steam.normalizeName("Tom Clancy's Rainbow Six® Siege™"), "tom clancys rainbow six siege");
    assert.equal(steam.normalizeName("Assassin’s Creed"), "assassins creed");
    assert.equal(steam.normalizeName("Dungeons & Dragons"), "dungeons and dragons");
});

test("normalizeName is empty-safe", () => {
    assert.equal(steam.normalizeName(""), "");
    assert.equal(steam.normalizeName("   "), "");
    assert.equal(steam.normalizeName("—"), "");
});

/* ------------------------------------------------------------------ */
/* isLikelyNoise                                                       */
/* ------------------------------------------------------------------ */

test("isLikelyNoise does not flag real game names", () => {
    assert.equal(steam.isLikelyNoise("Bethesda"), false);
    assert.equal(steam.isLikelyNoise("Demolition"), false);
    assert.equal(steam.isLikelyNoise("Demolition Derby"), false);
    assert.equal(steam.isLikelyNoise("Portal 2"), false);
    assert.equal(steam.isLikelyNoise("Civilization V"), false);
});

test("isLikelyNoise flags demos, playtests and extra bundles", () => {
    assert.equal(steam.isLikelyNoise("Demo"), true);
    assert.equal(steam.isLikelyNoise("Portal 2 - Demo"), true);
    assert.equal(steam.isLikelyNoise("Playtest"), true);
    assert.equal(steam.isLikelyNoise("Soundtrack"), true);
    assert.equal(steam.isLikelyNoise("Civilization V - Supporter Pack"), true);
});

/* ------------------------------------------------------------------ */
/* scoreName                                                           */
/* ------------------------------------------------------------------ */

test("scoreName ranks exact, prefix and inclusion", () => {
    assert.equal(steam.scoreName("Civilization V", "Civilization V"), 100);
    assert.equal(steam.scoreName("Half-Life", "Half-Life 2"), 80);
    assert.equal(steam.scoreName("Civilization V", "Sid Meier's Civilization V"), 60);
});

test("scoreName penalises noise candidates", () => {
    const clean = steam.scoreName("Civilization V", "Civilization V");
    const noisy = steam.scoreName("Civilization V", "Civilization V - Demo");
    assert.equal(clean, 100);
    assert.equal(noisy, 35, "prefix (80) minus the noise penalty (45)");
    assert.ok(noisy < clean, "a demo must score below the game itself");
});

test("scoreName stays inside 0..100 and handles empties", () => {
    assert.equal(steam.scoreName("", "Portal"), 0);
    assert.equal(steam.scoreName("Portal", ""), 0);
    const unrelated = steam.scoreName("Portal", "Civilization V");
    assert.ok(unrelated >= 0 && unrelated <= 100, "score out of range: " + unrelated);
});

test("scoreName does not treat a lone X as the tenth sequel", () => {
    assert.equal(steam.scoreName("Mega Man X", "Mega Man X"), 100);
    assert.ok(
        steam.scoreName("Mega Man X", "Mega Man 10") < 60,
        "a lone X must not clear the store-match threshold",
    );
    assert.ok(steam.scoreName("Civilization V", "Civilization 5") < 100, "a lone V is not proof of a sequel");
});

/* ------------------------------------------------------------------ */
/* mergeStoreResults                                                   */
/* ------------------------------------------------------------------ */

test("mergeStoreResults dedupes by AppID and lets earlier entries win", () => {
    const merged = steam.mergeStoreResults(
        [
            { id: 1, name: "A", type: "app" },
            { id: 2, name: "B", type: "app" },
        ],
        [
            { id: 2, name: "B duplicate", type: "app" },
            { id: 3, name: "C", type: "app" },
            null,
            { name: "missing id", type: "app" },
        ],
    );
    assert.deepEqual(merged.map((item) => item.id), [1, 2, 3]);
    assert.equal(merged[1].name, "B");
});

test("mergeStoreResults tolerates empty halves", () => {
    assert.deepEqual(steam.mergeStoreResults([], []), []);
    assert.equal(steam.mergeStoreResults([], [{ id: 5, name: "E", type: "app" }]).length, 1);
});

/* ------------------------------------------------------------------ */
/* parseAppIdInput / isShortcutAppId                                   */
/* ------------------------------------------------------------------ */

test("parseAppIdInput reads a bare AppID", () => {
    assert.equal(steam.parseAppIdInput("10"), 10);
    assert.equal(steam.parseAppIdInput("  730  "), 730);
    assert.equal(steam.parseAppIdInput("0"), null);
    assert.equal(steam.parseAppIdInput("99999999999999999999"), null);
});

test("parseAppIdInput reads store URLs and steam:// links", () => {
    assert.equal(steam.parseAppIdInput("https://store.steampowered.com/app/730/Counter-Strike_2/"), 730);
    assert.equal(steam.parseAppIdInput("http://store.steampowered.com/app/570/?snr=1"), 570);
    assert.equal(steam.parseAppIdInput("steam://store/440"), 440);
    assert.equal(steam.parseAppIdInput("store.steampowered.com/app/10"), 10);
});

test("parseAppIdInput refuses free text and non-app links", () => {
    assert.equal(steam.parseAppIdInput(""), null);
    assert.equal(steam.parseAppIdInput("the game 730 I mean"), null);
    assert.equal(steam.parseAppIdInput("App 730"), null);
    assert.equal(steam.parseAppIdInput("https://store.steampowered.com/dlc/730/x"), null);
    assert.equal(steam.parseAppIdInput("https://example.com/app/730"), null);
});

test("isShortcutAppId uses the high bit or the app type", () => {
    assert.equal(steam.isShortcutAppId(2147483648), true);
    assert.equal(steam.isShortcutAppId(3550000000), true);
    assert.equal(steam.isShortcutAppId(730), false);
    assert.equal(steam.isShortcutAppId(730, 1073741824), true);
    assert.equal(steam.isShortcutAppId(3550000000, 1), false);
});

/* ------------------------------------------------------------------ */
/* isUpdatePost                                                        */
/* ------------------------------------------------------------------ */

function news(title, tags) {
    return { gid: "1", title, url: "https://example.com", contents: "", date: 0, feedname: "", feedlabel: "", tags };
}

test("isUpdatePost keeps patch notes and hotfixes", () => {
    assert.equal(steam.isUpdatePost(news("Counter-Strike 2 Update", [])), true);
    assert.equal(steam.isUpdatePost(news("Release Notes for 11/21/2024", ["patchnotes"])), true);
    assert.equal(steam.isUpdatePost(news("Hotfix 1.2.3", ["updates"])), true);
    assert.equal(steam.isUpdatePost(news("Changelog", undefined)), true);
});

test("isUpdatePost drops announcement posts", () => {
    assert.equal(steam.isUpdatePost(news("Kingdom Come: Deliverance II - Awards", ["awards"])), false);
    assert.equal(steam.isUpdatePost(news("Community announcement", ["announcements"])), false);
    assert.equal(steam.isUpdatePost(news("Dev blog: our plans", [])), false);
});

/* ------------------------------------------------------------------ */
/* stripHtml                                                           */
/* ------------------------------------------------------------------ */

test("stripHtml removes BBCode, HTML and stray backslashes", () => {
    assert.equal(steam.stripHtml("[b]Bold[/b] and [i]italic[/i]"), "Bold and italic");
    assert.equal(steam.stripHtml("<p>Hello</p> <br/> world"), "Hello world");
    assert.equal(steam.stripHtml("[img src=\"{STEAM_CLAN_IMAGE}/1/a.jpg\"]Text"), "Text");
    assert.equal(steam.stripHtml("Hello\\world"), "Hello world");
    assert.ok(!steam.stripHtml("Line one\\\\Line two").includes("\\"), "no backslash may survive");
});

test("stripHtml decodes entities and collapses whitespace", () => {
    assert.equal(steam.stripHtml("Tom &amp; Jerry&#39;s &quot;show&quot;"), "Tom & Jerry's \"show\"");
    assert.equal(steam.stripHtml("&#x41;&#66;"), "AB");
    assert.equal(steam.stripHtml("a&nbsp;&nbsp;b"), "a b");
    assert.equal(steam.stripHtml("  a   b  "), "a b");
    assert.equal(steam.stripHtml(""), "");
});

test("stripHtml shares the RSS entity rules", () => {
    assert.equal(steam.stripHtml("a&bogus;b"), "a&bogus;b", "an unknown entity stays as text");
    assert.equal(steam.stripHtml("&amp;lt;"), "&lt;", "the ampersand is decoded last");
});

/* ------------------------------------------------------------------ */
/* firstImage                                                          */
/* ------------------------------------------------------------------ */

test("firstImage reads Steam's clan image markers", () => {
    assert.equal(
        steam.firstImage('[img src="{STEAM_CLAN_IMAGE}/123/abc.jpg"]'),
        "https://clan.akamai.steamstatic.com/images/123/abc.jpg",
    );
    assert.equal(
        steam.firstImage('[img src="{STEAM_CLAN_LOC_IMAGE}/456/def.png"]'),
        "https://clan.akamai.steamstatic.com/images/456/def.png",
    );
});

test("firstImage reads plain URLs and img tags", () => {
    assert.equal(steam.firstImage("[img]https://cdn.example/a.png[/img]"), "https://cdn.example/a.png");
    assert.equal(steam.firstImage('<img src="https://cdn.example/b.png" alt="x">'), "https://cdn.example/b.png");
    assert.equal(steam.firstImage("<img src='https://cdn.example/c.png'>"), "https://cdn.example/c.png");
});

test("firstImage ignores missing and non-http sources", () => {
    assert.equal(steam.firstImage(""), null);
    assert.equal(steam.firstImage("no picture here"), null);
    assert.equal(steam.firstImage('[img src="javascript:alert(1)"]'), null);
});

/* ------------------------------------------------------------------ */
/* errors: redaction, result helpers, failure classification           */
/* ------------------------------------------------------------------ */

test("redactSecrets never leaves a key or token behind", () => {
    assert.ok(!errors.redactSecrets("?key=SECRETVALUE&appid=10").includes("SECRETVALUE"));
    assert.ok(!errors.redactSecrets("&access_token=TOKENVALUE").includes("TOKENVALUE"));
    assert.ok(!errors.redactSecrets("&token=TOKENVALUE").includes("TOKENVALUE"));
});

test("classifyFailure maps auth, privacy, rate, server and network", () => {
    assert.equal(errors.classifyFailure(401, "").kind, "auth");
    assert.equal(errors.classifyFailure(403, "<html><body>Invalid key parameter</body></html>").kind, "auth");
    assert.equal(errors.classifyFailure(403, '{"error":"Profile is not public"}').kind, "privacy");
    assert.equal(errors.classifyFailure(403, '{"error":"Game details are private"}').kind, "privacy");
    assert.equal(errors.classifyFailure(403, "<html>Forbidden</html>").kind, "http");
    assert.equal(errors.classifyFailure(429, "").kind, "rate");
    assert.equal(errors.classifyFailure(500, "").kind, "server");
    assert.equal(errors.classifyFailure(503, "").kind, "server");
    assert.equal(errors.classifyFailure(404, "").kind, "http");
    // A bare JSON placeholder (an invalid AppID answers "{}") is not user text.
    assert.equal(errors.classifyFailure(400, "{}").message, "Steam request failed");
    assert.equal(errors.classifyFailure(400, "[]").message, "Steam request failed");
    assert.equal(errors.classifyFailure(400, "null").message, "Steam request failed");
    const network = errors.classifyFailure(0, "");
    assert.equal(network.kind, "network");
    assert.equal(network.status, 0);
});

test("classifyFailure keeps a short, redacted message", () => {
    const failure = errors.classifyFailure(
        500,
        "https://api.steampowered.com/ISteamNews/GetNewsForApp/v2/?appid=10&key=SECRETKEY123",
    );
    assert.equal(failure.status, 500);
    assert.ok(!failure.message.includes("SECRETKEY123"), "the key must be redacted");
    assert.ok(failure.message.length <= 240, "message must stay short");
    assert.ok(failure.message.length > 0, "message must explain the failure");
});

test("classifyPlayerPayload distinguishes privacy from a generic error", () => {
    assert.equal(errors.classifyPlayerPayload(undefined), null);
    assert.equal(errors.classifyPlayerPayload("Profile is not public").kind, "privacy");
    assert.equal(errors.classifyPlayerPayload("game not found").kind, "http");
});

test("parseFailure, noContextFailure, ok and fail build the contract shapes", () => {
    assert.equal(errors.parseFailure("bad json").kind, "parse");
    assert.equal(errors.parseFailure("bad json").status, 200);
    assert.equal(errors.noContextFailure().kind, "no-context");
    assert.equal(errors.noContextFailure().status, 0);

    const good = errors.ok([1, 2]);
    assert.deepEqual(good.data, [1, 2]);
    assert.equal(good.error, null);

    const bad = errors.fail({ kind: "server", status: 500, message: "down" });
    assert.equal(bad.data, null);
    assert.equal(bad.error.kind, "server");
});

/* ------------------------------------------------------------------ */
/* achievements-model: progress matrix                                 */
/* ------------------------------------------------------------------ */

const SCHEMA = {
    game: {
        availableGameStats: {
            achievements: [
                {
                    name: "ACH_WIN",
                    displayName: "Winner",
                    description: "Win once",
                    icon: "win.png",
                    icongray: "win_gray.png",
                    hidden: 0,
                },
                { name: "ACH_SECRET", displayName: "Secret", description: "", hidden: 1 },
            ],
        },
    },
};

const GLOBAL = {
    achievementpercentages: {
        achievements: [
            { name: "ACH_WIN", percent: "42.5" },
            { name: "ACH_SECRET", percent: "0.7" },
            { name: "NOT_IN_SCHEMA", percent: "90" },
        ],
    },
};

const PLAYER_ONE = {
    playerstats: {
        success: true,
        achievements: [
            { apiname: "ACH_WIN", achieved: 1, unlocktime: 1700000000 },
            { apiname: "ACH_SECRET", achieved: 0 },
        ],
    },
};

const PLAYER_NONE = {
    playerstats: {
        success: true,
        achievements: [
            { apiname: "ACH_WIN", achieved: 0 },
            { apiname: "ACH_SECRET", achieved: 0 },
        ],
    },
};

const PLAYER_REFUSED = { playerstats: { success: false, error: "Profile is not public" } };

const EMULATOR = {
    source: "gse",
    entries: 2,
    earned: { ACH_WIN: { earned: true, time: 1650000000 } },
};

/** Call buildAchievements and assert the contract return shape. */
function buildProgress(schema, player, global, emulator) {
    const build = exported(model, "buildAchievements");
    const result = build(schema, player, global, emulator);
    assert.ok(
        result && typeof result === "object",
        "buildAchievements must return { achievements, progressSource } (docs/CONTRACTS-0.2.0.md)",
    );
    assert.ok(Array.isArray(result.achievements), "buildAchievements().achievements must be an array");
    assert.ok(
        Object.prototype.hasOwnProperty.call(result, "progressSource"),
        "buildAchievements() must report progressSource",
    );
    return result;
}

function indexed(achievements) {
    const map = {};
    for (const achievement of achievements) {
        map[achievement.apiname] = achievement;
    }
    return map;
}

test("buildAchievements: Steam progress is the source when Steam answered", () => {
    const result = buildProgress(SCHEMA, PLAYER_ONE, GLOBAL);
    assert.equal(result.progressSource, "steam");
    assert.equal(result.achievements.length, 2);

    const byName = indexed(result.achievements);
    assert.equal(byName.ACH_WIN.unlocked, true);
    assert.equal(byName.ACH_WIN.unlockTime, 1700000000);
    assert.equal(byName.ACH_WIN.displayName, "Winner");
    assert.ok(Math.abs(byName.ACH_WIN.globalPercent - 42.5) < 1e-9);
    assert.equal(byName.ACH_WIN.hidden, false);

    assert.equal(byName.ACH_SECRET.unlocked, false);
    assert.equal(byName.ACH_SECRET.hidden, true);
    assert.ok(!("unlockTime" in byName.ACH_SECRET), "a locked achievement has no unlock time");
    assert.ok(Math.abs(byName.ACH_SECRET.globalPercent - 0.7) < 1e-9);
});

test("buildAchievements: 0 of N is real progress when Steam answered", () => {
    const result = buildProgress(SCHEMA, PLAYER_NONE, GLOBAL);
    assert.equal(result.progressSource, "steam");
    assert.equal(result.achievements.filter((achievement) => achievement.unlocked).length, 0);
    assert.equal(result.achievements.length, 2);
});

test("buildAchievements: emulator fills in when Steam refuses and a local store has entries", () => {
    const result = buildProgress(SCHEMA, PLAYER_REFUSED, GLOBAL, EMULATOR);
    assert.equal(result.progressSource, "emulator");

    const byName = indexed(result.achievements);
    assert.equal(byName.ACH_WIN.unlocked, true);
    assert.equal(byName.ACH_WIN.unlockTime, 1650000000);
    assert.equal(byName.ACH_SECRET.unlocked, false);
});

test("buildAchievements: refused with no emulator keeps the list and rarity but no progress", () => {
    const result = buildProgress(SCHEMA, PLAYER_REFUSED, GLOBAL);
    assert.equal(result.progressSource, null);
    assert.equal(result.achievements.length, 2);
    assert.equal(result.achievements.filter((achievement) => achievement.unlocked).length, 0);
    assert.ok(
        result.achievements.every((achievement) => achievement.unlocked === null),
        "unknown progress is null, not locked (#56)",
    );
    assert.ok(Math.abs(result.achievements[0].globalPercent - 42.5) < 1e-9);
});

test("buildAchievements: a missing player payload is not fake progress", () => {
    const result = buildProgress(SCHEMA, null, GLOBAL);
    assert.equal(result.progressSource, null);
    assert.equal(result.achievements.length, 2);
    assert.equal(result.achievements.filter((achievement) => achievement.unlocked).length, 0);
    assert.ok(result.achievements.every((achievement) => achievement.unlocked === null));
});

test("buildAchievements: unknown progress is null, never a fake locked (#56)", () => {
    const unknown = buildProgress(SCHEMA, PLAYER_REFUSED, GLOBAL);
    assert.equal(unknown.progressSource, null);
    for (const achievement of unknown.achievements) {
        assert.equal(achievement.unlocked, null, "an unproven achievement stays unknown");
        assert.ok(!("unlockTime" in achievement), "unknown progress has no unlock time");
    }

    // A proven source still answers true/false: null never leaks into a known view.
    const known = buildProgress(SCHEMA, PLAYER_NONE, GLOBAL);
    assert.equal(known.progressSource, "steam");
    assert.deepEqual(known.achievements.map((achievement) => achievement.unlocked), [false, false]);

    // The emulator store is a source too: a matched row is earned or locked, not unknown.
    const local = buildProgress(SCHEMA, PLAYER_REFUSED, GLOBAL, EMULATOR);
    assert.equal(local.progressSource, "emulator");
    assert.equal(indexed(local.achievements).ACH_WIN.unlocked, true);
    assert.equal(indexed(local.achievements).ACH_SECRET.unlocked, false);
});

test("buildAchievements: no API key means no list to show", () => {
    const result = buildProgress(null, null, GLOBAL);
    assert.deepEqual(result.achievements, []);
    assert.equal(result.progressSource, null);
});

test("buildAchievements: empty emulator store is not progress", () => {
    const result = buildProgress(SCHEMA, PLAYER_REFUSED, GLOBAL, { source: "gse", entries: 0, earned: {} });
    assert.equal(result.progressSource, null);
    assert.ok(result.achievements.every((achievement) => achievement.unlocked === null));
});

test("buildAchievements: Steam progress beats an emulator entry", () => {
    const emulator = {
        source: "goldberg",
        entries: 1,
        earned: { ACH_SECRET: { earned: true, time: 1650000000 } },
    };
    const result = buildProgress(SCHEMA, PLAYER_ONE, GLOBAL, emulator);
    assert.equal(result.progressSource, "steam");
    const byName = indexed(result.achievements);
    assert.equal(byName.ACH_SECRET.unlocked, false);
    assert.equal(byName.ACH_WIN.unlockTime, 1700000000);
});

test("buildAchievements: a local store with only locked rows reports an honest 0 of N", () => {
    // 0.3.0 emulator files list locked entries too. A matching, unearned store is a real
    // source with 0 unlocked; it must not fall through to "no progress at all".
    const emulator = {
        source: "gse",
        entries: 2,
        earned: { ACH_WIN: { earned: false, time: 0 }, ACH_SECRET: { earned: false, time: 0 } },
    };
    const result = buildProgress(SCHEMA, PLAYER_REFUSED, GLOBAL, emulator);
    assert.equal(result.progressSource, "emulator");
    assert.equal(result.achievements.length, 2);
    assert.equal(result.achievements.filter((achievement) => achievement.unlocked).length, 0);
    assert.equal(indexed(result.achievements).ACH_WIN.unlockTime, undefined);
});

test("buildAchievements: a store that only knows other games is not this game's progress", () => {
    const emulator = {
        source: "goldberg",
        entries: 3,
        earned: { SOME_OTHER_GAME: { earned: true, time: 1 } },
    };
    const result = buildProgress(SCHEMA, PLAYER_REFUSED, GLOBAL, emulator);
    assert.equal(result.progressSource, null);
    assert.equal(result.achievements.filter((achievement) => achievement.unlocked).length, 0);
    assert.ok(result.achievements.every((achievement) => achievement.unlocked === null));
});

test("buildAchievements: Steam wins over a matching local store even with 0 rows", () => {
    const player = { playerstats: { success: true, achievements: [] } };
    const emulator = {
        source: "gse",
        entries: 2,
        earned: { ACH_WIN: { earned: true, time: 1650000000 } },
    };
    const result = buildProgress(SCHEMA, player, GLOBAL, emulator);
    assert.equal(result.progressSource, "steam");
    const byName = indexed(result.achievements);
    assert.equal(byName.ACH_WIN.unlocked, false, "Steam progress must not be overwritten by the store");
    assert.equal(byName.ACH_WIN.unlockTime, undefined);
});

test("buildAchievements: hidden accepts 0/1 and booleans", () => {
    const schema = {
        game: {
            availableGameStats: {
                achievements: [
                    { name: "A", hidden: 1 },
                    { name: "B", hidden: 0 },
                    { name: "C", hidden: true },
                    { name: "D" },
                ],
            },
        },
    };
    const byName = indexed(buildProgress(schema, PLAYER_NONE, GLOBAL).achievements);
    assert.equal(byName.A.hidden, true);
    assert.equal(byName.B.hidden, false);
    assert.equal(byName.C.hidden, true);
    assert.equal(byName.D.hidden, false);
});

test("buildAchievements: displayName falls back to the API name", () => {
    const schema = { game: { availableGameStats: { achievements: [{ name: "ACH_NAMED" }] } } };
    const byName = indexed(buildProgress(schema, PLAYER_NONE, GLOBAL).achievements);
    assert.equal(byName.ACH_NAMED.displayName, "ACH_NAMED");
    assert.equal(byName.ACH_NAMED.unlocked, false);
});

test("buildAchievements: entries without an API name are dropped", () => {
    const schema = {
        game: {
            availableGameStats: {
                achievements: [{ name: "", displayName: "broken" }, { name: "ACH_OK" }],
            },
        },
    };
    const result = buildProgress(schema, PLAYER_NONE, GLOBAL);
    assert.equal(result.achievements.length, 1);
    assert.equal(result.achievements[0].apiname, "ACH_OK");
});

/* ------------------------------------------------------------------ */
/* store: sanitizeConfig / sanitizeMapping                             */
/* ------------------------------------------------------------------ */

test("sanitizeConfig returns the documented defaults for junk", () => {
    const sanitize = exported(store, "sanitizeConfig");
    for (const input of [undefined, null, {}, "garbage", 42]) {
        const config = sanitize(input);
        assert.equal(config.apiKey, "", "apiKey default");
        assert.equal(config.language, "english", "language default");
        assert.equal(config.autoResolve, true, "autoResolve default");
        assert.equal(config.showHiddenAchievements, false, "showHiddenAchievements default");
        assert.equal(config.readEmulatorStores, true, "readEmulatorStores default");
        assert.equal(config.showUnlockToasts, true, "showUnlockToasts default");
    }
});

test("sanitizeConfig keeps valid values and drops unknown keys", () => {
    const sanitize = exported(store, "sanitizeConfig");
    const config = sanitize({
        apiKey: "KEY",
        language: "russian",
        autoResolve: false,
        showHiddenAchievements: true,
        readEmulatorStores: false,
        showUnlockToasts: false,
        injected: "junk",
    });
    assert.equal(config.apiKey, "KEY");
    assert.equal(config.language, "russian");
    assert.equal(config.autoResolve, false);
    assert.equal(config.showHiddenAchievements, true);
    assert.equal(config.readEmulatorStores, false);
    assert.equal(config.showUnlockToasts, false);
    assert.ok(!("injected" in config), "unknown keys must not survive sanitising");
});

test("sanitizeConfig falls back per field on wrong types", () => {
    const sanitize = exported(store, "sanitizeConfig");
    const config = sanitize({ apiKey: 123, language: null, autoResolve: "yes", showHiddenAchievements: null });
    assert.equal(config.apiKey, "");
    assert.equal(config.language, "english");
    assert.equal(config.autoResolve, true);
    assert.equal(config.showHiddenAchievements, false);
    assert.equal(config.showUnlockToasts, true);
});

test("sanitizeMapping keeps valid entries and drops the rest", () => {
    const sanitize = exported(store, "sanitizeMapping");
    const result = sanitize({
        "3120000000": {
            appid: 3120000000,
            steamAppId: 730,
            name: "Counter-Strike 2",
            source: "store",
            confirmed: false,
            verified: true,
        },
        broken: { appid: "x" },
        empty: null,
        zero: { appid: 1, steamAppId: 0 },
    });
    assert.ok(result && typeof result === "object", "sanitizeMapping must return a record keyed by AppID");
    assert.deepEqual(Object.keys(result), ["3120000000"], "only the valid entry survives");

    const kept = result["3120000000"];
    assert.equal(kept.appid, 3120000000);
    assert.equal(kept.steamAppId, 730);
    assert.equal(kept.name, "Counter-Strike 2");
    assert.equal(kept.source, "store");
    assert.equal(kept.confirmed, false);
    assert.equal(kept.verified, true);
});

test("sanitizeMapping returns an empty record for junk", () => {
    const sanitize = exported(store, "sanitizeMapping");
    for (const input of [undefined, null, "garbage", 42, []]) {
        assert.deepEqual(sanitize(input), {}, "expected an empty record for " + JSON.stringify(input));
    }
});

test("sanitizeMapping keeps an old mapping that has no verified flag", () => {
    const sanitize = exported(store, "sanitizeMapping");
    const result = sanitize({
        "3550000000": {
            appid: 3550000000,
            steamAppId: 10,
            name: "Counter-Strike",
            source: "owned",
            confirmed: true,
        },
    });
    const kept = result["3550000000"];
    assert.ok(kept, "a mapping stored by an older version must survive");
    assert.equal(kept.confirmed, true);
    assert.ok(kept.verified !== true, "an old mapping is not verified");
});

/* ------------------------------------------------------------------ */
/* dom: placeholder candidate                                          */
/* ------------------------------------------------------------------ */

function metrics(overrides) {
    return Object.assign(
        {
            width: 600,
            height: 160,
            borderStyle: "dashed",
            display: "flex",
            visibility: "visible",
            textLength: 40,
            fixed: false,
        },
        overrides,
    );
}

test("isPlaceholderCandidate accepts a dashed, visible box", () => {
    const isCandidate = exported(dom, "isPlaceholderCandidate");
    assert.equal(isCandidate(metrics({})), true);
    assert.equal(isCandidate(metrics({ display: "block" })), true);
    assert.equal(isCandidate(metrics({ borderStyle: "Dashed" })), true, "borderStyle is matched case-insensitively");
});

test("isPlaceholderCandidate honours the exact size boundaries", () => {
    const isCandidate = exported(dom, "isPlaceholderCandidate");
    assert.equal(isCandidate(metrics({ width: 240 })), true, "240 is wide enough");
    assert.equal(isCandidate(metrics({ width: 239 })), false, "239 is too narrow");
    assert.equal(isCandidate(metrics({ height: 60 })), true, "60 is tall enough");
    assert.equal(isCandidate(metrics({ height: 59 })), false, "59 is too short");
    assert.equal(isCandidate(metrics({ textLength: 599 })), true, "559 characters still fit");
    assert.equal(isCandidate(metrics({ textLength: 600 })), false, "600 characters is a real page block, not the placeholder");
});

test("isPlaceholderCandidate rejects boxes that are not the placeholder", () => {
    const isCandidate = exported(dom, "isPlaceholderCandidate");
    assert.equal(isCandidate(metrics({ width: 120 })), false, "too narrow");
    assert.equal(isCandidate(metrics({ height: 20 })), false, "too short");
    assert.equal(isCandidate(metrics({ borderStyle: "solid" })), false, "no dashed border");
    assert.equal(isCandidate(metrics({ borderStyle: "none" })), false, "no border at all");
    assert.equal(isCandidate(metrics({ display: "none" })), false, "hidden by display");
    assert.equal(isCandidate(metrics({ visibility: "hidden" })), false, "hidden by visibility");
    assert.equal(isCandidate(metrics({ visibility: "collapse" })), false, "collapsed by visibility");
    assert.equal(isCandidate(metrics({ fixed: true })), false, "a fixed overlay is not the page placeholder");
});

test("overlayIsDx12 reads the renderer hint and ignores unknown/null", () => {
    const isDx12 = exported(overlay, "overlayIsDx12");
    assert.equal(isDx12(null), false, "no status means no proven DX12 game");
    assert.equal(isDx12({ ok: true, renderer: "dx12" }), true, "strong markers are DX12");
    assert.equal(isDx12({ ok: true, renderer: "unknown" }), false, "unknown stays D3D11-compatible");
    assert.equal(isDx12({ ok: true }), false, "an older backend without renderer is not DX12");
});

test("overlayLoaderKind prefers the backend loader and falls back to gseExperimental", () => {
    const kind = exported(overlay, "overlayLoaderKind");
    assert.equal(kind(null), "blocked", "an unknown status blocks the loader");
    assert.equal(kind({ ok: false }), "blocked", "a failed status blocks the loader");
    assert.equal(kind({ ok: true, loader: "load_dlls" }), "load_dlls", "the emulator hook wins");
    assert.equal(kind({ ok: true, loader: "dxgi" }), "dxgi", "the plugin proxy is reported");
    assert.equal(kind({ ok: true, loader: "blocked" }), "blocked", "a conflict blocks the loader");
    assert.equal(kind({ ok: true }), "blocked", "an older backend without a loader field stays blocked");
});

test("overlayLoaderBlockedReason reads the backend reason", () => {
    const reason = exported(overlay, "overlayLoaderBlockedReason");
    assert.equal(reason(null), "", "no status has no reason");
    assert.equal(reason({ ok: false, loaderReason: "dxgi-conflict" }), "", "a failed status is not evidence");
    assert.equal(reason({ ok: true, loaderReason: "dxgi-conflict" }), "dxgi-conflict");
    assert.equal(reason({ ok: true, loaderReason: "not-64-bit" }), "not-64-bit");
    assert.equal(reason({ ok: true }), "", "an older backend has no reason");
});

test("overlayCanMigrate only allows a Goldberg target", () => {
    const canMigrate = exported(overlay, "overlayCanMigrate");
    assert.equal(canMigrate(null), false, "no status cannot migrate");
    assert.equal(canMigrate({ ok: false, emulator: "goldberg" }), false, "a failed status cannot migrate");
    assert.equal(canMigrate({ ok: true, emulator: "rune" }), false, "RUNE saves are not a Goldberg target");
    assert.equal(canMigrate({ ok: true, emulator: "codex" }), false, "CODEX is not a Goldberg target");
    assert.equal(canMigrate({ ok: true, emulator: "gse" }), true, "GSE still targets Goldberg");
    assert.equal(canMigrate({ ok: true, emulator: "goldberg" }), true, "Goldberg targets itself");
    assert.equal(
        canMigrate({ ok: true, emulator: "", saves: { active: "rune", target: null, sources: [] } }),
        false,
        "saves.active is the fallback for an older backend",
    );
});

test("overlayStatus normalizes the RUNE emulator and the dxgi loader", async () => {
    const overlayStatus = exported(overlay, "overlayStatus");
    setCallable("overlay_status", async () =>
        JSON.stringify({
            ok: true,
            installed: false,
            dllPresent: false,
            configPresent: false,
            gseExperimental: false,
            loadDir: "C:/game/steam_settings/load_dlls",
            renderer: "unknown",
            emulator: "rune",
            emulatorAppId: "2054970",
            emulatorUser: "RUNE",
            exe64: true,
            loader: "dxgi",
            loaderReason: "",
            loaderPath: "C:/game/dxgi.dll",
            loaderInstalled: false,
            loaderConflict: false,
            icons: { manifest: true, count: 7, dir: "C:/game/steam_settings/load_dlls/icons" },
            saves: { active: "rune", target: null, sources: [] },
        }),
    );
    const status = await overlayStatus("C:/game/TestGame.exe", 2054970);
    assert.equal(status.emulator, "rune");
    assert.equal(status.emulatorAppId, "2054970");
    assert.equal(status.emulatorUser, "RUNE");
    assert.equal(status.exe64, true);
    assert.equal(status.loader, "dxgi");
    assert.equal(status.loaderPath, "C:/game/dxgi.dll");
    assert.equal(status.loaderInstalled, false);
    assert.equal(status.loaderConflict, false);
    assert.equal(status.icons.manifest, true);
    assert.equal(status.icons.count, 7);
    assert.equal(status.saves.active, "rune");
    resetCallables();
});

test("syncOverlayIcons forwards the icon URLs, rarity and the normalized count", async () => {
    const sync = exported(overlay, "syncOverlayIcons");
    let seen = null;
    setCallable("overlay_icons", async (args) => {
        seen = JSON.parse(args.payload);
        return JSON.stringify({ ok: true, count: 2 });
    });
    const result = await sync("C:/game/TestGame.exe", 3204330, [
        { apiname: "class_0_unlocked", icon: "https://shared.fastly.steamstatic.com/a.jpg", icongray: "" },
        {
            apiname: "class_1_unlocked",
            icon: "",
            icongray: "https://cdn.akamai.steamstatic.com/b.jpg",
            globalPercent: 4.5,
        },
        {
            apiname: "bogus_percent",
            icon: "https://shared.fastly.steamstatic.com/c.jpg",
            icongray: "",
            globalPercent: "12",
        },
        { apiname: "no_art", icon: "", icongray: "" },
    ]);
    assert.equal(result.ok, true);
    assert.equal(result.count, 2);
    assert.equal(seen.steamAppId, 3204330);
    assert.equal(seen.icons.length, 3, "achievements without art are dropped");
    assert.deepEqual(
        seen.icons[0],
        {
            name: "class_0_unlocked",
            icon: "https://shared.fastly.steamstatic.com/a.jpg",
            icongray: "",
            percent: null,
        },
        "an unknown rarity travels as null, never as a made-up number",
    );
    assert.equal(seen.icons[1].percent, 4.5, "the global unlock percentage rides along with the art");
    assert.equal(seen.icons[2].percent, null, "a non-numeric percentage is not forwarded");
    resetCallables();
});

test("syncOverlayIcons skips the backend when nothing has art", async () => {
    const sync = exported(overlay, "syncOverlayIcons");
    let calls = 0;
    setCallable("overlay_icons", async () => {
        calls += 1;
        return JSON.stringify({ ok: true, count: 0 });
    });
    const result = await sync("C:/game/TestGame.exe", 3204330, [{ apiname: "x", icon: "", icongray: "" }]);
    assert.equal(result.count, 0);
    assert.equal(calls, 0, "no callable without icon URLs");
    resetCallables();
});

test("the overlay card starts expanded and remembers being folded away", () => {
    assert.equal(overlay.OVERLAY_CARD_KEY, "steam-shortcut-news.overlay-card-hidden");
    const data = installStorage();
    const load = exported(overlay, "loadOverlayCardHidden");
    const save = exported(overlay, "saveOverlayCardHidden");

    assert.equal(load(), false, "no stored choice keeps the developer card expanded");

    save(true);
    assert.equal(data.get("steam-shortcut-news.overlay-card-hidden"), "1", "hiding writes the documented 1");
    assert.equal(load(), true, "a persisted 1 folds the card");

    save(false);
    assert.equal(data.get("steam-shortcut-news.overlay-card-hidden"), "0", "showing writes an explicit 0");
    assert.equal(load(), false, "an explicit 0 keeps the card open");

    data.set("steam-shortcut-news.overlay-card-hidden", "yes");
    assert.equal(load(), false, "only the exact 1 counts as hidden");

    globalThis.localStorage = {
        getItem() {
            throw new Error("storage blocked");
        },
        setItem() {
            throw new Error("storage blocked");
        },
    };
    assert.equal(load(), false, "unreadable storage falls back to expanded");
    save(true);
    delete globalThis.localStorage;
});

test("a plugin copy on the real AppID falls back to the shortcut store", async () => {
    const progress = exported(api, "fetchEmulatorProgress");
    const calls = [];
    setCallable("read_emulator_achievements", async (args) => {
        const { appid } = args;
        calls.push(appid);
        if (appid === 2054970) {
            // The real AppID has no store: only the plugin's fallback copy.
            return JSON.stringify({
                source: "plugin",
                entries: 1,
                earned: { class_0_unlocked: { earned: true, time: 1 } },
                sources: ["plugin"],
                cached: true,
            });
        }
        return JSON.stringify({
            source: "gse",
            entries: 3,
            earned: { class_0_unlocked: { earned: true, time: 1 } },
            sources: ["gse"],
        });
    });
    const result = await progress(2054970, 2185555232);
    assert.equal(result.error, null);
    assert.equal(result.data.source, "gse", "the shortcut store wins over the plugin copy");
    assert.equal(result.data.entries, 3);
    assert.deepEqual(calls, [2054970, 2185555232], "both AppIDs are asked in order");
    resetCallables();
});

test("installOverlay reports the dxgi loader", async () => {
    const install = exported(overlay, "installOverlay");
    setCallable("overlay_install", async (args) => {
        const payload = JSON.parse(args.payload);
        assert.equal(payload.exePath, "C:/game/TestGame.exe");
        assert.equal(payload.steamAppId, 2054970);
        return JSON.stringify({
            ok: true,
            loader: "dxgi",
            loaderPath: "C:/game/dxgi.dll",
            gseExperimental: false,
            renderer: "unknown",
        });
    });
    const result = await install({
        exePath: "C:/game/TestGame.exe",
        appid: 2185555232,
        steamAppId: 2054970,
        gameName: "Test",
        language: "russian",
    });
    assert.equal(result.ok, true);
    assert.equal(result.loader, "dxgi");
    assert.equal(result.loaderPath, "C:/game/dxgi.dll");
    resetCallables();
});

test("removeOverlayEverywhere keeps the icons and counts every game", async () => {
    const bulk = exported(overlay, "removeOverlayEverywhere");
    const calls = [];
    setCallable("overlay_remove", async (args) => {
        calls.push(JSON.parse(args.payload));
        return JSON.stringify({ ok: true, iconsKept: true });
    });
    const progress = [];
    const result = await bulk(
        [
            { appid: 1, name: "A", exePath: "C:/a/A.exe", steamAppId: 10 },
            { appid: 2, name: "B", exePath: "", steamAppId: 20 },
            { appid: 3, name: "C", exePath: "C:/c/C.exe", steamAppId: null },
        ],
        (done, total) => progress.push([done, total]),
    );
    assert.equal(result.done, 2);
    assert.equal(result.skipped, 1);
    assert.equal(result.failed, 0);
    assert.deepEqual(calls.map((call) => call.exePath), ["C:/a/A.exe", "C:/c/C.exe"]);
    assert.ok(calls.every((call) => call.keepIcons === true), "the bulk remove keeps the icons");
    assert.deepEqual(progress, [[1, 3], [2, 3], [3, 3]]);
    resetCallables();
});

test("installOverlayEverywhere skips unmatched shortcuts and counts failures", async () => {
    const bulk = exported(overlay, "installOverlayEverywhere");
    const payloads = [];
    setCallable("overlay_install", async (args) => {
        const payload = JSON.parse(args.payload);
        payloads.push(payload);
        return JSON.stringify({ ok: payload.appid !== 3, gseExperimental: false });
    });
    const result = await bulk(
        [
            { appid: 1, name: "A", exePath: "C:/a/A.exe", steamAppId: 10 },
            { appid: 2, name: "B", exePath: "C:/b/B.exe", steamAppId: null },
            { appid: 3, name: "C", exePath: "C:/c/C.exe", steamAppId: 30 },
        ],
        { language: "russian", sound: false },
    );
    assert.equal(result.done, 1);
    assert.equal(result.skipped, 1);
    assert.equal(result.failed, 1);
    assert.deepEqual(result.reasons, ["C"]);
    assert.deepEqual(payloads.map((payload) => payload.appid), [1, 3]);
    assert.equal(payloads[0].gameName, "A");
    assert.equal(payloads[0].language, "russian");
    assert.equal(payloads[0].sound, false);
    resetCallables();
});

test("overlayStatus normalizes the renderer and save stores", async () => {
    const overlayStatus = exported(overlay, "overlayStatus");
    setCallable("overlay_status", async () =>
        JSON.stringify({
            ok: true,
            installed: false,
            dllPresent: false,
            configPresent: false,
            gseExperimental: true,
            loadDir: "load_dlls",
            renderer: "dx12",
            saves: {
                target: { key: "goldberg", path: "C:/goldberg/remote", exists: true, files: 1, bytes: 197820 },
                sources: [
                    { key: "rune", path: "C:/rune/remote", exists: true, files: 4, bytes: 1484160 },
                    { key: "gse", path: "C:/gse/remote", exists: false, files: 0, bytes: 0 },
                ],
            },
        }),
    );
    const status = await overlayStatus("D:/Games/DD2/DD2.exe", 2054970);
    assert.equal(status.renderer, "dx12");
    assert.equal(status.saves.target.key, "goldberg");
    assert.equal(status.saves.sources.length, 2);
    assert.equal(status.saves.sources[0].files, 4);
    assert.equal(status.saves.sources[0].bytes, 1484160);
    resetCallables();
});

test("overlayStatus omits steamAppId when the mapping is unresolved", async () => {
    const overlayStatus = exported(overlay, "overlayStatus");
    let seen = null;
    setCallable("overlay_status", async (args) => {
        seen = JSON.parse(args.payload);
        return JSON.stringify({
            ok: true,
            installed: false,
            dllPresent: false,
            configPresent: false,
            gseExperimental: false,
            loadDir: "",
            renderer: "unknown",
        });
    });
    const status = await overlayStatus("D:/Games/DD2/DD2.exe", null);
    assert.equal("steamAppId" in seen, false);
    assert.equal(status.renderer, "unknown");
    assert.equal(status.saves, undefined);
    resetCallables();
});

test("overlayStatus carries the achievement store and migrateOverlayAchievements normalizes the merge", async () => {
    const overlayStatus = exported(overlay, "overlayStatus");
    setCallable("overlay_status", async () =>
        JSON.stringify({
            ok: true,
            installed: false,
            dllPresent: false,
            configPresent: false,
            gseExperimental: true,
            loadDir: "load_dlls",
            renderer: "unknown",
            achievements: { source: "rune", entries: 11, sources: ["rune", "gse"] },
        }),
    );
    const status = await overlayStatus("D:/Games/DD2/DD2.exe", 2054970);
    assert.equal(status.achievements.source, "rune");
    assert.equal(status.achievements.entries, 11);
    assert.deepEqual(status.achievements.sources, ["rune", "gse"]);

    const migrate = exported(overlay, "migrateOverlayAchievements");
    setCallable("overlay_migrate_achievements", async (args) => {
        const payload = JSON.parse(args.payload);
        assert.equal(payload.from, "rune");
        assert.equal(payload.steamAppId, 2054970);
        return JSON.stringify({
            ok: true,
            from: "rune",
            target: "goldberg",
            migrated: 11,
            targetPath: "C:/goldberg/achievements.json",
            backup: "C:/goldberg/achievements.json.bak-1",
        });
    });
    const result = await migrate("D:/Games/DD2/DD2.exe", 2054970, "rune");
    assert.equal(result.ok, true);
    assert.equal(result.migrated, 11);
    assert.equal(result.backup, "C:/goldberg/achievements.json.bak-1");
    resetCallables();
});

test("migrateOverlaySaves forwards the source and normalizes the copy result", async () => {
    const migrate = exported(overlay, "migrateOverlaySaves");
    setCallable("overlay_migrate_saves", async (args) => {
        const payload = JSON.parse(args.payload);
        assert.equal(payload.from, "rune");
        assert.equal(payload.steamAppId, 2054970);
        return JSON.stringify({
            ok: true,
            from: "rune",
            target: "goldberg",
            copied: 4,
            backups: 1,
            targetPath: "C:/goldberg/remote",
        });
    });
    const result = await migrate("D:/Games/DD2/DD2.exe", 2054970, "rune");
    assert.equal(result.ok, true);
    assert.equal(result.copied, 4);
    assert.equal(result.backups, 1);
    resetCallables();
});

/* ------------------------------------------------------------------ */
/* unlocks: emulator snapshots and the toast bus                       */
/* ------------------------------------------------------------------ */

test("earnedNames keeps only entries the store marked earned", () => {
    const earnedNames = exported(unlocks, "earnedNames");
    const names = earnedNames({
        source: "rune",
        entries: 3,
        earned: {
            ACH_A: { earned: true, time: 1 },
            ACH_B: { earned: false, time: 0 },
            ACH_C: { earned: true, time: 0 },
        },
    });
    assert.deepEqual([...names].sort(), ["ACH_A", "ACH_C"]);
    assert.equal(earnedNames(null).size, 0);
    assert.equal(earnedNames({ source: "", entries: 0, earned: {} }).size, 0);
});

test("newEarnedNames reports only additions and keeps file order", () => {
    const newEarnedNames = exported(unlocks, "newEarnedNames");
    assert.deepEqual(newEarnedNames(new Set(["ACH_A"]), new Set(["ACH_B", "ACH_A", "ACH_C"])), ["ACH_B", "ACH_C"]);
    assert.deepEqual(newEarnedNames(new Set(["A", "B"]), new Set(["B", "A"])), []);
    assert.deepEqual(newEarnedNames(new Set(), new Set(["ACH_A"])), ["ACH_A"]);
});

test("emitUnlock delivers once and survives a throwing listener", () => {
    const subscribe = exported(unlocks, "subscribeToUnlocks");
    const emit = exported(unlocks, "emitUnlock");
    const reset = exported(unlocks, "resetAnnouncedUnlocks");
    reset();

    const seen = [];
    const unsubscribeFirst = subscribe((event) => {
        seen.push(event.achievement.apiname);
        throw new Error("listener failure must not stop delivery");
    });
    const unsubscribeSecond = subscribe((event) => seen.push("second:" + event.achievement.apiname));

    const event = {
        appid: 3120000000,
        steamAppId: 730,
        gameName: "Counter-Strike 2",
        achievement: {
            apiname: "ACH_TEST",
            displayName: "Test",
            description: "",
            icon: "",
            icongray: "",
            hidden: false,
            unlocked: true,
            unlockTime: 1,
        },
        source: "rune",
    };

    emit(event);
    emit(event);
    assert.deepEqual(
        seen,
        ["ACH_TEST", "second:ACH_TEST"],
        "the duplicate is dropped and a throw does not block the second listener",
    );

    unsubscribeFirst();
    unsubscribeSecond();
    reset();
    emit({ ...event, achievement: { ...event.achievement, apiname: "ACH_TEST" } });
    assert.equal(seen.length, 2, "with every listener unsubscribed nothing is delivered");
});

/* ------------------------------------------------------------------ */
/* emulator schema and per-game fix decisions                          */
/* ------------------------------------------------------------------ */

test("schemaFromAchievements builds the emulator achievements.json shape", () => {
    const toSchema = exported(emulatorSchema, "schemaFromAchievements");
    const rows = toSchema([
        {
            apiname: "class_0_unlocked",
            displayName: "Peasant",
            description: "Reach the first class",
            icon: "https://cdn/icon.jpg",
            icongray: "https://cdn/gray.jpg",
            hidden: true,
            unlocked: false,
        },
        {
            apiname: "finish_the_game",
            displayName: "",
            description: "",
            icon: "",
            icongray: "",
            hidden: false,
            unlocked: true,
        },
    ]);
    assert.deepEqual(rows, [
        {
            name: "class_0_unlocked",
            displayName: "Peasant",
            description: "Reach the first class",
            hidden: "1",
        },
        {
            name: "finish_the_game",
            displayName: "finish_the_game",
            description: "",
            hidden: "0",
        },
    ]);
});

test("emulator fix decisions sanitise, persist and clear", () => {
    const data = new Map();
    globalThis.localStorage = {
        getItem: (key) => (data.has(key) ? data.get(key) : null),
        setItem: (key, value) => data.set(key, String(value)),
        removeItem: (key) => data.delete(key),
    };

    const remember = exported(emulatorSchema, "rememberEmulatorFix");
    const get = exported(emulatorSchema, "getEmulatorFixDecision");
    const loadAll = exported(emulatorSchema, "loadEmulatorFixes");
    const clear = exported(emulatorSchema, "clearEmulatorFixes");

    remember(3204330, "done");
    remember(-123, "declined");
    remember(0, "done");

    const all = loadAll();
    assert.deepEqual(all, { "3204330": "done" }, "only positive numeric keys with known states survive");
    assert.equal(get(3204330), "done");
    assert.equal(get(42), null);

    localStorage.setItem("steam-shortcut-news.emulator-fixes", JSON.stringify({ "1": "nonsense", "2": "declined" }));
    assert.deepEqual(loadAll(), { "2": "declined" });

    clear();
    assert.deepEqual(loadAll(), {});
    delete globalThis.localStorage;
});

/* ------------------------------------------------------------------ */
/* api: envelope handling and failure classification (#10, #14)        */
/* ------------------------------------------------------------------ */

/** A 0.3.0 JSON envelope as the Lua callable returns it. */
function envelopeString(ok, status, body, error) {
    return JSON.stringify({ ok, status, body, error, cached: false });
}

function okEnvelope(payload) {
    const body = typeof payload === "string" ? payload : JSON.stringify(payload);
    return envelopeString(true, 200, body, "");
}

function failEnvelope(error, body, status) {
    return envelopeString(false, status === undefined ? 0 : status, body === undefined ? "" : body, error);
}

test("request classifies api_get rejections instead of calling them network (#10)", async () => {
    const fetchGlobalPercentages = exported(api, "fetchGlobalPercentages");
    resetCallables();
    try {
        const cases = [["invalid_url", "invalid-url"], ["internal", "internal"], ["not_allowed", "not-allowed"]];
        for (const pair of cases) {
            setCallable("api_get", async () => {
                throw new Error(pair[0]);
            });
            const result = await fetchGlobalPercentages(730);
            assert.equal(result.error.kind, pair[1], pair[0] + " must keep its own kind");
            assert.equal(result.error.status, 0);
        }

        setCallable("api_get", async () => {
            throw new Error("socket hang up");
        });
        const network = await fetchGlobalPercentages(731);
        assert.equal(network.error.kind, "network");

        setCallable("api_get", async () => {
            throw new Error("fetch failed: internal server error");
        });
        const prose = await fetchGlobalPercentages(732);
        assert.equal(prose.error.kind, "network", "ordinary prose must not hijack the internal kind");
    } finally {
        resetCallables();
    }
});

test("requestRaw keeps the body as text and request<T> still parses JSON", async () => {
    const requestRaw = exported(api, "requestRaw");
    const fetchPatchNotes = exported(api, "fetchPatchNotes");
    const fetchGlobalPercentages = exported(api, "fetchGlobalPercentages");
    const feed = [
        "<rss><channel><item>",
        '<guid isPermaLink="false">build#27045800</guid>',
        "<title>Game update</title>",
        "<link>https://steamdb.info/patchnotes/27045800/</link>",
        "<pubDate>Tue, 01 Dec 2026 00:59:55 +0000</pubDate>",
        "<description>SteamDB Build 27045800</description>",
        "</item></channel></rss>",
    ].join("");

    resetCallables();
    try {
        // A text body (RSS) comes back untouched, envelope or not.
        setCallable("api_get", async () => okEnvelope("<rss><channel></channel></rss>"));
        const raw = await requestRaw("https://steamdb.info/api/PatchnotesRSS/?appid=730");
        assert.equal(raw.error, null);
        assert.equal(raw.data, "<rss><channel></channel></rss>");

        setCallable("api_get", async () => "<rss/>");
        assert.equal((await requestRaw("https://steamdb.info/api/PatchnotesRSS/?appid=731")).data, "<rss/>");

        // JSON callers are unaffected: request<T> parses the very same body.
        setCallable("api_get", async () => okEnvelope({ achievementpercentages: { achievements: [] } }));
        const global = await fetchGlobalPercentages(730);
        assert.equal(global.error, null);
        assert.deepEqual(global.data.achievementpercentages.achievements, []);

        // An envelope whose body was already decoded is serialised again, not dropped.
        setCallable("api_get", async () => ({
            ok: true,
            status: 200,
            body: { achievementpercentages: { achievements: [] } },
            error: "",
        }));
        const decoded = await fetchGlobalPercentages(732);
        assert.equal(decoded.error, null);
        assert.deepEqual(decoded.data.achievementpercentages.achievements, []);

        // Failures keep the same classification as before the split.
        setCallable("api_get", async () => failEnvelope("forbidden", "Access denied by Steam", 403));
        const denied = await requestRaw("https://steamdb.info/api/PatchnotesRSS/?appid=733");
        assert.ok(denied.error, "a 403 is a failure");
        assert.equal(denied.error.status, 403);
        assert.doesNotMatch(denied.error.message, /forbidden/i, "no raw reason word in the message");

        // Backend reason words become their own kinds without leaking as text.
        setCallable("api_get", async () => failEnvelope("invalid_url", "only https URLs are supported"));
        const invalidUrl = await requestRaw("https://steamdb.info/api/PatchnotesRSS/?appid=734");
        assert.equal(invalidUrl.error.kind, "invalid-url");
        assert.equal(invalidUrl.error.message, "only https URLs are supported");

        setCallable("api_get", async () => ({ ok: false, status: 0, error: "not_allowed", body: "endpoint not allowed" }));
        const blocked = await requestRaw("https://steamdb.info/api/PatchnotesRSS/?appid=735");
        assert.equal(blocked.error.kind, "not-allowed");

        // fetchPatchNotes parses the feed; an invalid AppID is never requested.
        let calls = 0;
        setCallable("api_get", async (args) => {
            calls += 1;
            assert.match(requestedUrl(args), /^https:\/\/steamdb\.info\/api\/PatchnotesRSS\/\?appid=730$/);
            return okEnvelope(feed);
        });
        const notes = await fetchPatchNotes(730);
        assert.equal(notes.error, null);
        assert.equal(notes.data.length, 1);
        assert.equal(notes.data[0].buildId, "27045800");
        assert.equal(calls, 1);

        const invalid = await fetchPatchNotes(0);
        assert.equal(invalid.error, null);
        assert.deepEqual(invalid.data, []);
        assert.equal(calls, 1, "an invalid AppID is never requested");
    } finally {
        resetCallables();
    }
});

/* ------------------------------------------------------------------ */
/* runtime helpers: storage, callables, config                         */
/* ------------------------------------------------------------------ */

/** A fresh Map-backed localStorage so each test starts from a known store. */
function installStorage() {
    const data = new Map();
    globalThis.localStorage = {
        get length() {
            return data.size;
        },
        key(index) {
            return Array.from(data.keys())[index] ?? null;
        },
        getItem(key) {
            const name = String(key);
            return data.has(name) ? data.get(name) : null;
        },
        setItem(key, value) {
            data.set(String(key), String(value));
        },
        removeItem(key) {
            data.delete(String(key));
        },
        clear() {
            data.clear();
        },
    };
    return data;
}

function baseConfig(overrides) {
    return {
        apiKey: "",
        language: "english",
        autoResolve: true,
        showHiddenAchievements: false,
        readEmulatorStores: true,
        showUnlockToasts: true,
        ...(overrides || {}),
    };
}

function contextPayload(steamid64, known) {
    return JSON.stringify({
        steamid64,
        steamid_known: known === undefined ? true : known,
        steam_path: "C:/Steam",
        userdata_path: "C:/Steam/userdata",
    });
}

/** Wait until a stubbed callable has actually been entered. */
async function waitFor(predicate, label) {
    for (let attempt = 0; attempt < 100; attempt += 1) {
        if (predicate()) {
            return;
        }
        await new Promise((resolveTick) => setImmediate(resolveTick));
    }
    assert.fail("timed out waiting for " + label);
}

/** url of the api_get argument, as the stub receives it. */
function requestedUrl(args) {
    return String(args && args.url ? args.url : "");
}

/* ------------------------------------------------------------------ */
/* resolve: owned games cache generation, TTL and force (#12)          */
/* ------------------------------------------------------------------ */

test("owned games are cached for an hour and force bypasses the cache (#12)", async () => {
    installStorage();
    const getOwnedGames = exported(resolver, "getOwnedGames");
    const invalidateOwnedGames = exported(resolver, "invalidateOwnedGames");
    const clearContextCache = exported(contextModule, "clearContextCache");
    clearContextCache();
    invalidateOwnedGames();
    resetCallables();

    let calls = 0;
    setCallable("get_context", async () => contextPayload("76561198000000101"));
    setCallable("api_get", async () => {
        calls += 1;
        return okEnvelope({ response: { game_count: 1, games: [{ appid: 10, name: "Game " + calls }] } });
    });

    const realNow = Date.now;
    let now = 1000000000;
    Date.now = () => now;
    try {
        const first = await getOwnedGames(baseConfig({ apiKey: "KEY" }));
        assert.deepEqual(first.games.map((game) => game.name), ["Game 1"]);
        assert.equal(first.visible, true);
        assert.equal(first.error, null);
        assert.equal(calls, 1);

        const fromCache = await getOwnedGames(baseConfig({ apiKey: "KEY" }));
        assert.deepEqual(fromCache.games.map((game) => game.name), ["Game 1"], "a second read is served from the cache");
        assert.equal(calls, 1);

        now += 60 * 60 * 1000 + 1;
        const expired = await getOwnedGames(baseConfig({ apiKey: "KEY" }));
        assert.deepEqual(expired.games.map((game) => game.name), ["Game 2"], "the hour TTL expired");
        assert.equal(calls, 2);

        const forced = await getOwnedGames(baseConfig({ apiKey: "KEY" }), { force: true });
        assert.deepEqual(forced.games.map((game) => game.name), ["Game 3"], "force must still refetch");
        assert.equal(calls, 3);
    } finally {
        Date.now = realNow;
        resetCallables();
        clearContextCache();
        invalidateOwnedGames();
    }
});

test("invalidating owned games drops a stale in-flight answer (#12)", async () => {
    installStorage();
    const getOwnedGames = exported(resolver, "getOwnedGames");
    const invalidateOwnedGames = exported(resolver, "invalidateOwnedGames");
    const clearContextCache = exported(contextModule, "clearContextCache");
    clearContextCache();
    invalidateOwnedGames();
    resetCallables();

    let calls = 0;
    let firstStarted = false;
    let releaseFirst;
    const firstGate = new Promise((resolveGate) => {
        releaseFirst = resolveGate;
    });
    setCallable("get_context", async () => contextPayload("76561198000000102"));
    setCallable("api_get", async () => {
        calls += 1;
        if (calls === 1) {
            firstStarted = true;
            await firstGate;
            return okEnvelope({ response: { game_count: 1, games: [{ appid: 1, name: "Stale" }] } });
        }
        return okEnvelope({ response: { game_count: 1, games: [{ appid: 2, name: "Fresh" }] } });
    });

    try {
        const pending = getOwnedGames(baseConfig({ apiKey: "KEY" }));
        await waitFor(() => firstStarted, "the first owned-games request");

        invalidateOwnedGames();
        releaseFirst();

        const stale = await pending;
        assert.deepEqual(stale.games.map((game) => game.name), ["Stale"], "the caller still gets the answer it asked for");

        const fresh = await getOwnedGames(baseConfig({ apiKey: "KEY" }));
        assert.deepEqual(fresh.games.map((game) => game.name), ["Fresh"]);
        assert.equal(calls, 2, "the stale generation must not repopulate the cache");
    } finally {
        resetCallables();
        clearContextCache();
        invalidateOwnedGames();
    }
});

test("a positive game_count without a games list is unknown ownership (#52)", async () => {
    installStorage();
    const fetchOwnedGames = exported(api, "fetchOwnedGames");
    const getOwnedGames = exported(resolver, "getOwnedGames");
    const clearContextCache = exported(contextModule, "clearContextCache");
    const invalidateOwnedGames = exported(resolver, "invalidateOwnedGames");
    clearContextCache();
    invalidateOwnedGames();
    resetCallables();

    try {
        setCallable("api_get", async () => okEnvelope({ response: { game_count: 150 } }));
        const withheld = await fetchOwnedGames("KEY", "76561198000000104");
        assert.equal(withheld.error, null);
        assert.deepEqual(withheld.data, { games: [], visible: false }, "a withheld list is not an empty library");

        setCallable("get_context", async () => contextPayload("76561198000000104"));
        const owned = await getOwnedGames(baseConfig({ apiKey: "KEY" }));
        assert.deepEqual(owned, { games: null, visible: false, error: null }, "ownership stays unknown, not 'not owned'");

        setCallable("api_get", async () => okEnvelope({ response: {} }));
        const privateProfile = await fetchOwnedGames("KEY", "76561198000000104");
        assert.deepEqual(
            privateProfile.data,
            { games: [], visible: false },
            "a bare response (private profile) is withheld, not an empty library",
        );

        setCallable("api_get", async () => okEnvelope({ response: { game_count: 0 } }));
        const empty = await fetchOwnedGames("KEY", "76561198000000104");
        assert.deepEqual(empty.data, { games: [], visible: true }, "an explicit zero count is a visible empty library");
    } finally {
        resetCallables();
        clearContextCache();
        invalidateOwnedGames();
    }
});

test("getOwnedGames keeps ownership unknown for an unproven account (#13)", async () => {
    installStorage();
    const getOwnedGames = exported(resolver, "getOwnedGames");
    const invalidateOwnedGames = exported(resolver, "invalidateOwnedGames");
    const clearContextCache = exported(contextModule, "clearContextCache");
    clearContextCache();
    invalidateOwnedGames();
    resetCallables();

    let apiCalls = 0;
    setCallable("get_context", async () => contextPayload("", false));
    setCallable("api_get", async () => {
        apiCalls += 1;
        throw new Error("the library must not be requested without a proven account");
    });
    try {
        const result = await getOwnedGames(baseConfig({ apiKey: "KEY" }));
        assert.deepEqual(result, { games: null, visible: false, error: null });
        assert.equal(apiCalls, 0);
    } finally {
        resetCallables();
        clearContextCache();
        invalidateOwnedGames();
    }
});

/* ------------------------------------------------------------------ */
/* resolve: manual wins, no unverified persistence (#6, #8)            */
/* ------------------------------------------------------------------ */

test("resolveShortcut keeps a manual mapping saved while it was resolving (#6)", async () => {
    installStorage();
    const resolveShortcut = exported(resolver, "resolveShortcut");
    const loadMapping = exported(store, "loadMapping");
    const saveMapping = exported(store, "saveMapping");
    const clearContextCache = exported(contextModule, "clearContextCache");
    clearContextCache();
    resetCallables();

    let searchStarted = false;
    let releaseSearch;
    const searchGate = new Promise((resolveGate) => {
        releaseSearch = resolveGate;
    });
    setCallable("get_context", async () => contextPayload("76561198000000103"));
    setCallable("api_get", async (args) => {
        const url = requestedUrl(args);
        if (url.includes("storesearch")) {
            searchStarted = true;
            await searchGate;
            return okEnvelope({ items: [{ id: 620, name: "Portal 2", type: "app" }] });
        }
        if (url.includes("appdetails")) {
            return okEnvelope({ "620": { success: true, data: { name: "Portal 2", type: "game" } } });
        }
        throw new Error("unexpected url " + url);
    });

    try {
        const pending = resolveShortcut({ appid: 3120000000, name: "Portal 2" }, baseConfig());
        await waitFor(() => searchStarted, "the store search");

        saveMapping({
            "3120000000": {
                appid: 3120000000,
                steamAppId: 400,
                name: "Portal (manual)",
                source: "manual",
                confirmed: true,
            },
        });
        releaseSearch();

        const result = await pending;
        assert.equal(result.steamAppId, 400, "the explicit AppID must win over the in-flight guess");
        assert.equal(result.source, "manual");
        assert.equal(loadMapping()["3120000000"].steamAppId, 400);
        assert.equal(loadMapping()["3120000000"].source, "manual");
    } finally {
        resetCallables();
        clearContextCache();
    }
});

test("resolveShortcut never persists an unverified store guess (#8)", async () => {
    installStorage();
    const resolveShortcut = exported(resolver, "resolveShortcut");
    const loadMapping = exported(store, "loadMapping");
    const clearContextCache = exported(contextModule, "clearContextCache");
    clearContextCache();
    resetCallables();

    setCallable("get_context", async () => contextPayload("76561198000000104"));
    setCallable("api_get", async (args) => {
        const url = requestedUrl(args);
        if (url.includes("storesearch")) {
            return okEnvelope({ items: [{ id: 730, name: "Some Game", type: "app" }] });
        }
        return failEnvelope("server_error", "upstream down", 500);
    });

    try {
        const result = await resolveShortcut({ appid: 3120000001, name: "Some Game" }, baseConfig());
        assert.equal(result, null, "an unverifiable guess is not a mapping");
        assert.deepEqual(loadMapping(), {}, "and must not be written to storage");
    } finally {
        resetCallables();
        clearContextCache();
    }
});

test("resolveShortcut persists a store mapping only after appdetails verified it", async () => {
    installStorage();
    const resolveShortcut = exported(resolver, "resolveShortcut");
    const loadMapping = exported(store, "loadMapping");
    const clearContextCache = exported(contextModule, "clearContextCache");
    clearContextCache();
    resetCallables();

    setCallable("get_context", async () => contextPayload("76561198000000105"));
    setCallable("api_get", async (args) => {
        const url = requestedUrl(args);
        if (url.includes("storesearch")) {
            return okEnvelope({ items: [{ id: 620, name: "Portal 2", type: "app" }] });
        }
        if (url.includes("appdetails")) {
            return okEnvelope({ "620": { success: true, data: { name: "Portal 2", type: "game" } } });
        }
        throw new Error("unexpected url " + url);
    });

    try {
        const result = await resolveShortcut({ appid: 3120000002, name: "Portal 2" }, baseConfig());
        assert.equal(result.steamAppId, 620);
        assert.equal(result.source, "store");
        assert.equal(result.verified, true);
        assert.equal(loadMapping()["3120000002"].verified, true);
    } finally {
        resetCallables();
        clearContextCache();
    }
});

test("resolveShortcut retries a legacy unverified store mapping (#8)", async () => {
    installStorage();
    const resolveShortcut = exported(resolver, "resolveShortcut");
    const loadMapping = exported(store, "loadMapping");
    const saveMapping = exported(store, "saveMapping");
    const clearContextCache = exported(contextModule, "clearContextCache");
    clearContextCache();
    resetCallables();

    saveMapping({
        "3120000003": {
            appid: 3120000003,
            steamAppId: 400,
            name: "Portal",
            source: "store",
            confirmed: false,
        },
    });

    setCallable("get_context", async () => contextPayload("76561198000000106"));
    setCallable("api_get", async (args) => {
        const url = requestedUrl(args);
        if (url.includes("storesearch")) {
            return okEnvelope({ items: [{ id: 620, name: "Portal 2", type: "app" }] });
        }
        if (url.includes("appdetails")) {
            return okEnvelope({ "620": { success: true, data: { name: "Portal 2", type: "game" } } });
        }
        throw new Error("unexpected url " + url);
    });

    try {
        const result = await resolveShortcut({ appid: 3120000003, name: "Portal 2" }, baseConfig());
        assert.equal(result.steamAppId, 620, "the legacy guess was re-resolved");
        assert.equal(result.verified, true);
        assert.equal(loadMapping()["3120000003"].verified, true);
    } finally {
        resetCallables();
        clearContextCache();
    }
});

test("resolveShortcut returns a legacy mapping unchanged when the retry fails (#8)", async () => {
    installStorage();
    const resolveShortcut = exported(resolver, "resolveShortcut");
    const loadMapping = exported(store, "loadMapping");
    const saveMapping = exported(store, "saveMapping");
    const clearContextCache = exported(contextModule, "clearContextCache");
    clearContextCache();
    resetCallables();

    saveMapping({
        "3120000004": {
            appid: 3120000004,
            steamAppId: 400,
            name: "Portal",
            source: "store",
            confirmed: false,
        },
    });
    const legacy = loadMapping()["3120000004"];

    setCallable("get_context", async () => contextPayload("76561198000000107"));
    setCallable("api_get", async () => failEnvelope("network", ""));

    try {
        const result = await resolveShortcut({ appid: 3120000004, name: "Portal" }, baseConfig());
        assert.deepEqual(result, legacy, "the stored entry is still returned");
        assert.deepEqual(loadMapping()["3120000004"], legacy, "and it is not rewritten");
    } finally {
        resetCallables();
        clearContextCache();
    }
});

test("resolveShortcut trusts manual, owned and verified mappings without any request", async () => {
    installStorage();
    const resolveShortcut = exported(resolver, "resolveShortcut");
    const saveMapping = exported(store, "saveMapping");
    const clearContextCache = exported(contextModule, "clearContextCache");
    clearContextCache();
    resetCallables();

    let calls = 0;
    setCallable("get_context", async () => {
        calls += 1;
        return contextPayload("76561198000000108");
    });
    setCallable("api_get", async () => {
        calls += 1;
        throw new Error("a final mapping must not hit the network");
    });

    try {
        const finals = [
            { source: "manual", confirmed: true },
            { source: "owned", confirmed: true },
            { source: "store", confirmed: false, verified: true },
        ];
        for (const entry of finals) {
            const mapping = {
                appid: 3120000005,
                steamAppId: 400,
                name: "Portal",
                source: entry.source,
                confirmed: entry.confirmed,
            };
            if (entry.verified !== undefined) {
                mapping.verified = entry.verified;
            }
            saveMapping({ "3120000005": mapping });
            const result = await resolveShortcut({ appid: 3120000005, name: "Portal" }, baseConfig());
            assert.equal(result.source, entry.source);
            assert.equal(result.steamAppId, 400);
        }
        assert.equal(calls, 0, "no context lookup and no API call for a final mapping");
    } finally {
        resetCallables();
        clearContextCache();
    }
});

/* ------------------------------------------------------------------ */
/* context: steamidKnown and account switches (#13)                    */
/* ------------------------------------------------------------------ */

test("getContext parses steamid_known, including an honest unknown account (#13)", async () => {
    installStorage();
    const getContext = exported(contextModule, "getContext");
    const clearContextCache = exported(contextModule, "clearContextCache");
    resetCallables();
    clearContextCache();

    try {
        setCallable("get_context", async () => contextPayload("76561198000000201", true));
        const known = await getContext();
        assert.equal(known.steamid64, "76561198000000201");
        assert.equal(known.steamidKnown, true);
        assert.equal(known.userdataPath, "C:/Steam/userdata");

        clearContextCache();
        setCallable("get_context", async () => contextPayload("", false));
        const unknown = await getContext();
        assert.ok(unknown, "an empty id with steamid_known=false is a valid unknown context");
        assert.equal(unknown.steamid64, "");
        assert.equal(unknown.steamidKnown, false);

        clearContextCache();
        setCallable("get_context", async () => JSON.stringify({ steamid64: "76561198000000202" }));
        const legacy = await getContext();
        assert.equal(legacy.steamidKnown, true, "an older backend has no flag; a non-empty id is its proof");

        clearContextCache();
        setCallable("get_context", async () => JSON.stringify({ steamid64: "" }));
        assert.equal(await getContext(), null, "no id and no flag is not a context");
    } finally {
        resetCallables();
        clearContextCache();
    }
});

test("getContext drops the cache when Steam reports another account (#13)", async () => {
    installStorage();
    const getContext = exported(contextModule, "getContext");
    const clearContextCache = exported(contextModule, "clearContextCache");
    resetCallables();
    clearContextCache();

    setCallable("get_context", async () => contextPayload("76561198000000203", true));
    const before = await getContext();
    assert.equal(before.steamid64, "76561198000000203");

    globalThis.SteamClient = {
        User: {
            GetCurrentUser: () => ({ steamid: "76561198000000204" }),
        },
    };
    try {
        setCallable("get_context", async () => contextPayload("76561198000000204", true));
        const after = await getContext();
        assert.equal(after.steamid64, "76561198000000204", "the cached previous account must be dropped");
    } finally {
        delete globalThis.SteamClient;
        resetCallables();
        clearContextCache();
    }
});

test("getContext refuses an in-flight answer for a previous account (#13)", async () => {
    installStorage();
    const getContext = exported(contextModule, "getContext");
    const clearContextCache = exported(contextModule, "clearContextCache");
    resetCallables();
    clearContextCache();

    let answerStarted = false;
    let releaseAnswer;
    const gate = new Promise((resolveGate) => {
        releaseAnswer = resolveGate;
    });
    setCallable("get_context", async () => {
        answerStarted = true;
        await gate;
        return contextPayload("76561198000000205", true);
    });

    globalThis.SteamClient = {
        User: {
            GetCurrentUser: () => ({ steamid: "76561198000000206" }),
        },
    };
    try {
        const pending = getContext();
        await waitFor(() => answerStarted, "the context call");
        releaseAnswer();
        assert.equal(await pending, null, "an answer for the old account must not be returned");

        setCallable("get_context", async () => contextPayload("76561198000000206", true));
        const after = await getContext();
        assert.equal(after.steamid64, "76561198000000206");
    } finally {
        delete globalThis.SteamClient;
        resetCallables();
        clearContextCache();
    }
});

test("getContext retries a failed lookup after a short backoff (#33)", async () => {
    installStorage();
    const getContext = exported(contextModule, "getContext");
    const clearContextCache = exported(contextModule, "clearContextCache");
    resetCallables();
    clearContextCache();

    let calls = 0;
    setCallable("get_context", async () => {
        calls += 1;
        if (calls === 1) {
            throw new Error("the Steam path is not ready yet");
        }
        return contextPayload("76561198000000210", true);
    });

    const realNow = Date.now;
    let now = 1000000000;
    Date.now = () => now;
    try {
        assert.equal(await getContext(), null, "a failed lookup is not a context");
        assert.equal(await getContext(), null, "the failure is reused during the backoff");
        assert.equal(calls, 1, "a failed lookup must not be hammered");

        now += contextModule.CONTEXT_RETRY_MS;
        const recovered = await getContext();
        assert.ok(recovered, "the retry returns the proven account");
        assert.equal(recovered.steamid64, "76561198000000210");
        assert.equal(calls, 2, "the next call after the backoff retries");

        assert.equal((await getContext()).steamid64, "76561198000000210");
        assert.equal(calls, 2, "a proven account is cached for the session");
    } finally {
        Date.now = realNow;
        resetCallables();
        clearContextCache();
    }
});

test("getContext retries an unknown account and caches it once proven (#33)", async () => {
    installStorage();
    const getContext = exported(contextModule, "getContext");
    const clearContextCache = exported(contextModule, "clearContextCache");
    resetCallables();
    clearContextCache();

    let calls = 0;
    setCallable("get_context", async () => {
        calls += 1;
        return calls === 1 ? contextPayload("", false) : contextPayload("76561198000000211", true);
    });

    const realNow = Date.now;
    let now = 1000000000;
    Date.now = () => now;
    try {
        const unknown = await getContext();
        assert.equal(unknown.steamidKnown, false);
        for (let attempt = 0; attempt < 4; attempt += 1) {
            const again = await getContext();
            assert.equal(again.steamidKnown, false, "the unknown answer is reused during the backoff");
        }
        assert.equal(calls, 1, "an unknown account is not re-asked on every call");

        now += contextModule.CONTEXT_RETRY_MS;
        const known = await getContext();
        assert.ok(known, "the retry returns the proven account");
        assert.equal(known.steamid64, "76561198000000211");
        assert.equal(known.steamidKnown, true);
        assert.equal(calls, 2);

        await getContext();
        assert.equal(calls, 2, "the proven account is cached");
    } finally {
        Date.now = realNow;
        resetCallables();
        clearContextCache();
    }
});

test("getContext drops a cached unknown once Steam starts answering (#33)", async () => {
    installStorage();
    const getContext = exported(contextModule, "getContext");
    const clearContextCache = exported(contextModule, "clearContextCache");
    resetCallables();
    clearContextCache();

    let calls = 0;
    setCallable("get_context", async () => {
        calls += 1;
        return contextPayload("", false);
    });

    try {
        const unknown = await getContext();
        assert.equal(unknown.steamidKnown, false);
        assert.equal(calls, 1);

        globalThis.SteamClient = {
            User: {
                GetCurrentUser: () => ({ steamid: "76561198000000212" }),
            },
        };
        setCallable("get_context", async () => {
            calls += 1;
            return contextPayload("76561198000000212", true);
        });
        const known = await getContext();
        assert.ok(known, "a live GetCurrentUser() bypasses the backoff");
        assert.equal(known.steamid64, "76561198000000212");
        assert.equal(calls, 2, "the cached unknown is dropped when Steam starts answering");
    } finally {
        delete globalThis.SteamClient;
        resetCallables();
        clearContextCache();
    }
});

test("loadAchievementsFor never asks player stats for an unproven account (#13)", async () => {
    installStorage();
    const loadAchievementsFor = exported(resolver, "loadAchievementsFor");
    const clearContextCache = exported(contextModule, "clearContextCache");
    const invalidateOwnedGames = exported(resolver, "invalidateOwnedGames");
    clearContextCache();
    invalidateOwnedGames();
    resetCallables();

    const urls = [];
    setCallable("get_context", async () => contextPayload("", false));
    setCallable("api_get", async (args) => {
        const url = requestedUrl(args);
        urls.push(url);
        if (url.includes("GetOwnedGames")) {
            throw new Error("no owned games request without an account");
        }
        if (url.includes("GetSchemaForGame")) {
            return okEnvelope({
                game: {
                    availableGameStats: {
                        achievements: [
                            { name: "first", displayName: "First", description: "", icon: "", icongray: "" },
                        ],
                    },
                },
            });
        }
        if (url.includes("GetGlobalAchievementPercentagesForApp")) {
            return okEnvelope({ achievementpercentages: { achievements: [{ name: "first", percent: "50.0" }] } });
        }
        if (url.includes("GetPlayerAchievements")) {
            throw new Error("player stats must not be requested for an unproven account");
        }
        throw new Error("unexpected url " + url);
    });

    try {
        const view = await loadAchievementsFor(730, baseConfig({ apiKey: "KEY", readEmulatorStores: false }));
        assert.equal(view.hasApiKey, true);
        assert.equal(view.owned, null);
        assert.equal(view.progressSource, null);
        assert.equal(view.progressError.kind, "no-context");
        assert.equal(view.achievements.length, 1);
        assert.ok(urls.some((url) => url.includes("GetSchemaForGame")), "the list is still loaded");
    } finally {
        resetCallables();
        clearContextCache();
        invalidateOwnedGames();
    }
});

test("concurrent achievement loads share one request set (#53)", async () => {
    installStorage();
    const loadAchievementsFor = exported(resolver, "loadAchievementsFor");
    const clearContextCache = exported(contextModule, "clearContextCache");
    const invalidateOwnedGames = exported(resolver, "invalidateOwnedGames");
    clearContextCache();
    invalidateOwnedGames();
    resetCallables();

    const urls = [];
    let emulatorCalls = 0;
    let schemaStarted = false;
    let releaseSchema;
    const schemaGate = new Promise((resolveGate) => {
        releaseSchema = resolveGate;
    });
    setCallable("get_context", async () => contextPayload("76561198000000220"));
    setCallable("read_emulator_achievements", () => {
        emulatorCalls += 1;
        return JSON.stringify({
            source: "goldberg",
            entries: 1,
            earned: { first: { earned: true, time: 1 } },
        });
    });
    setCallable("api_get", async (args) => {
        const url = requestedUrl(args);
        urls.push(url);
        if (url.includes("GetOwnedGames")) {
            return okEnvelope({ response: { game_count: 1, games: [{ appid: 730, name: "CS2" }] } });
        }
        if (url.includes("GetSchemaForGame")) {
            schemaStarted = true;
            await schemaGate;
            return okEnvelope({
                game: {
                    availableGameStats: {
                        achievements: [
                            { name: "first", displayName: "First", description: "", icon: "", icongray: "" },
                        ],
                    },
                },
            });
        }
        if (url.includes("GetGlobalAchievementPercentagesForApp")) {
            return okEnvelope({ achievementpercentages: { achievements: [{ name: "first", percent: "50.0" }] } });
        }
        if (url.includes("GetPlayerAchievements")) {
            return okEnvelope({ playerstats: { success: true, achievements: [] } });
        }
        throw new Error("unexpected url " + url);
    });

    try {
        const first = loadAchievementsFor(730, baseConfig({ apiKey: "KEY" }));
        await waitFor(() => schemaStarted, "the first schema request");
        const second = loadAchievementsFor(730, baseConfig({ apiKey: "KEY" }));
        releaseSchema();

        const [a, b] = await Promise.all([first, second]);
        assert.deepEqual(a, b, "both callers get the same achievement view");

        const count = (fragment) => urls.filter((url) => url.includes(fragment)).length;
        assert.equal(count("GetOwnedGames"), 1, "the library is requested once");
        assert.equal(count("GetSchemaForGame"), 1, "the schema is requested once");
        assert.equal(count("GetGlobalAchievementPercentagesForApp"), 1, "global rarity is requested once");
        assert.equal(count("GetPlayerAchievements"), 1, "player progress is requested once");
        assert.equal(emulatorCalls, 1, "the emulator store is read once");
    } finally {
        resetCallables();
        clearContextCache();
        invalidateOwnedGames();
    }
});

/* ------------------------------------------------------------------ */
/* library: unknown vs empty (#9)                                      */
/* ------------------------------------------------------------------ */

test("getShortcuts returns null when the library cannot be read (#9)", () => {
    const getShortcuts = exported(libraryModule, "getShortcuts");
    try {
        delete globalThis.collectionStore;
        delete globalThis.appStore;
        assert.equal(getShortcuts(), null, "no globals at all is unknown, not empty");

        globalThis.collectionStore = { allAppsCollection: { allApps: "not an array" } };
        globalThis.appStore = { allApps: 42 };
        assert.equal(getShortcuts(), null, "non-arrays are unknown");

        globalThis.collectionStore = {
            get allAppsCollection() {
                throw new Error("collection store unavailable");
            },
        };
        globalThis.appStore = {
            get allApps() {
                throw new Error("app store unavailable");
            },
        };
        assert.equal(getShortcuts(), null, "two throwing globals are unknown");
    } finally {
        delete globalThis.collectionStore;
        delete globalThis.appStore;
    }
});

test("getShortcuts returns [] only after a successful empty read (#9)", () => {
    const getShortcuts = exported(libraryModule, "getShortcuts");
    try {
        globalThis.collectionStore = { allAppsCollection: { allApps: [] } };
        delete globalThis.appStore;
        assert.deepEqual(getShortcuts(), [], "a successful empty read is an empty library");

        globalThis.collectionStore = {
            allAppsCollection: {
                allApps: [
                    { appid: 3120000000, display_name: "Doom (1993)" },
                    { appid: 730, display_name: "Counter-Strike 2" },
                ],
            },
        };
        globalThis.appStore = { allApps: [] };
        const shortcuts = getShortcuts();
        assert.equal(shortcuts.length, 1, "only the shortcut AppID survives");
        assert.equal(shortcuts[0].appid, 3120000000);
        assert.equal(shortcuts[0].name, "Doom (1993)");

        delete globalThis.collectionStore;
        globalThis.appStore = { allApps: [{ appid: 3120000001, display_name: "Quake" }] };
        assert.deepEqual(getShortcuts(), [{ appid: 3120000001, name: "Quake" }], "appStore.allApps is the fallback");
    } finally {
        delete globalThis.collectionStore;
        delete globalThis.appStore;
    }
});

/* ------------------------------------------------------------------ */
/* library: the launch path must belong to the shortcut (0.9.3)        */
/* ------------------------------------------------------------------ */

test("shortcutExeFrom rejects an answer that names another game", () => {
    const shortcutExeFrom = exported(libraryModule, "shortcutExeFrom");
    assert.equal(
        shortcutExeFrom(3120000000, { strShortcutExe: '"C:\\Games\\Elin\\Elin.exe"' }),
        "C:\\Games\\Elin\\Elin.exe",
        "a matching object answers with the unquoted path",
    );
    assert.equal(
        shortcutExeFrom(3120000000, { appid: 3221911840, strShortcutExe: "C:\\Games\\DD2\\DD2.exe" }),
        "",
        "another game's details are refused",
    );
    assert.equal(
        shortcutExeFrom(3120000000, { unAppID: 3221911840, strExePath: "C:\\Games\\DD2\\DD2.exe" }),
        "",
        "the store's own id field is honoured too",
    );
    assert.equal(
        shortcutExeFrom(3120000000, { appid: 3120000000, strShortcutExe: "C:\\Games\\Elin\\Elin.exe" }),
        "C:\\Games\\Elin\\Elin.exe",
        "a matching id is accepted",
    );
    assert.equal(shortcutExeFrom(3120000000, null), "");
    assert.equal(
        shortcutExeFrom(3120000000, { strShortcutExe: "C:\\Games\\Elin\\Elin.exe" }),
        "C:\\Games\\Elin\\Elin.exe",
        "legacy objects without an id still answer",
    );
});

test("getShortcutExe prefers the per-AppID overview over the details store", () => {
    const getShortcutExe = exported(libraryModule, "getShortcutExe");
    try {
        globalThis.appStore = {
            GetAppOverviewByAppID: (id) =>
                id === 3120000000 ? { appid: id, strShortcutExe: "C:\\Games\\Elin\\Elin.exe" } : null,
        };
        globalThis.appDetailsStore = {
            GetAppDetails: () => ({ appid: 3221911840, strShortcutExe: "C:\\Games\\DD2\\DD2.exe" }),
        };
        assert.equal(getShortcutExe(3120000000), "C:\\Games\\Elin\\Elin.exe", "the overview wins");
        assert.equal(getShortcutExe(3120000001), "", "a details answer for another game is not used");
    } finally {
        delete globalThis.appStore;
        delete globalThis.appDetailsStore;
    }
});

/* ------------------------------------------------------------------ */
/* use-store: value-stable snapshots (#26)                             */
/* ------------------------------------------------------------------ */

test("configsEqual and mappingsEqual compare values, not identity", () => {
    const configsEqual = exported(useStoreModule, "configsEqual");
    const mappingsEqual = exported(useStoreModule, "mappingsEqual");

    const config = baseConfig();
    assert.equal(configsEqual(config, { ...config }), true);
    assert.equal(configsEqual(config, { ...config, showHiddenAchievements: true }), false);
    assert.equal(configsEqual(config, { ...config, apiKey: "KEY" }), false);

    const mapping = { appid: 1, steamAppId: 2, name: "Portal", source: "manual", confirmed: true };
    assert.equal(mappingsEqual({ "1": mapping }, { "1": { ...mapping } }), true);
    assert.equal(mappingsEqual({ "1": mapping }, { "1": { ...mapping, verified: false } }), false);
    assert.equal(mappingsEqual({ "1": mapping }, { "1": { ...mapping, name: "Portal 2" } }), false);
    assert.equal(mappingsEqual({ "1": mapping }, {}), false);
    assert.equal(mappingsEqual({ "1": mapping }, { "2": { ...mapping } }), false);
});

test("readStableConfig and readStableMapping keep identity while values are equal (#26)", () => {
    installStorage();
    const readStableConfig = exported(useStoreModule, "readStableConfig");
    const readStableMapping = exported(useStoreModule, "readStableMapping");
    const saveConfig = exported(store, "saveConfig");
    const saveMapping = exported(store, "saveMapping");

    const configA = readStableConfig();
    const configB = readStableConfig();
    assert.equal(configA, configB, "an unchanged config keeps its previous object");

    saveConfig({ ...configA, apiKey: "STABLE-KEY" });
    const configC = readStableConfig();
    assert.notEqual(configC, configA, "a real change produces a new object");
    assert.equal(configC.apiKey, "STABLE-KEY");

    const mappingA = readStableMapping();
    const mappingB = readStableMapping();
    assert.equal(mappingA, mappingB, "an unchanged mapping keeps its previous object");

    saveMapping({
        "3120000000": { appid: 3120000000, steamAppId: 730, name: "CS", source: "owned", confirmed: true },
    });
    const mappingC = readStableMapping();
    assert.notEqual(mappingC, mappingA);
    assert.equal(mappingC["3120000000"].steamAppId, 730);

    // A save that repeats the stored values must not disturb identity: that is the
    // extra refetch this issue is about.
    saveMapping(mappingC);
    assert.equal(readStableMapping(), mappingC, "a no-op save must not invalidate the snapshot");
    saveConfig(configC);
    assert.equal(readStableConfig(), configC, "a no-op save must not invalidate the config snapshot");
});

test("saveConfig reports a refused storage write instead of claiming it applied (#51)", () => {
    installStorage();
    const saveConfig = exported(store, "saveConfig");
    const saveMapping = exported(store, "saveMapping");
    const loadConfig = exported(store, "loadConfig");

    assert.equal(saveConfig(baseConfig({ apiKey: "SAVED-KEY" })), true, "a write that landed answers true");
    assert.equal(loadConfig().apiKey, "SAVED-KEY");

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

        assert.equal(saveConfig(baseConfig({ apiKey: "LOST-KEY" })), false, "a refused write answers false");
        assert.equal(loadConfig().apiKey, "SAVED-KEY", "storage still holds the last config that landed");
        assert.equal(
            saveMapping({ "1": { appid: 1, steamAppId: 2, name: "Portal", source: "manual", confirmed: true } }),
            false,
            "the mapping write reports the same failure",
        );
        assert.ok(warnings.some((line) => line.includes("localStorage")), "the failure is logged");
        assert.ok(warnings.every((line) => !line.includes("LOST-KEY")), "the API key never reaches the log");
    } finally {
        console.warn = realWarn;
        if (descriptor) {
            Object.defineProperty(globalThis, "localStorage", descriptor);
        } else {
            globalThis.localStorage = previous;
        }
    }
});

/* ------------------------------------------------------------------ */
/* ui-css: one shared stylesheet per document                          */
/* ------------------------------------------------------------------ */

const uiCss = await load("../frontend/core/ui-css.ts");
const theme = await load("../frontend/core/theme.ts");

function fakeStyleDocument() {
    const byId = new Map();
    const head = {
        children: [],
        appendChild(node) {
            this.children.push(node);
            if (node.id) {
                byId.set(node.id, node);
            }
        },
    };
    return {
        head,
        get styles() {
            return head.children;
        },
        getElementById(id) {
            return byId.get(id) ?? null;
        },
        createElement(tag) {
            return {
                tagName: tag,
                id: "",
                textContent: "",
                remove() {
                    const index = head.children.indexOf(this);
                    if (index >= 0) {
                        head.children.splice(index, 1);
                    }
                    if (this.id) {
                        byId.delete(this.id);
                    }
                },
            };
        },
    };
}

test("ensureUiStyles injects one stylesheet per document and is idempotent", () => {
    assert.ok(!uiCss.loadError, String(uiCss.loadError));
    const doc = fakeStyleDocument();
    uiCss.ensureUiStyles(doc);
    uiCss.ensureUiStyles(doc);
    assert.equal(doc.styles.length, 1, "the second call must not add a second style element");
    assert.equal(doc.styles[0].id, uiCss.UI_STYLE_ID);
    assert.match(doc.styles[0].textContent, /\.scn-card/);

    const other = fakeStyleDocument();
    uiCss.ensureUiStyles(other);
    assert.equal(other.styles.length, 1, "each document gets its own stylesheet");

    uiCss.removeUiStyles(doc);
    assert.equal(doc.styles.length, 0);
    assert.equal(other.styles.length, 1, "removing one document does not touch another");
});

test("UI_CSS is self-contained and respects reduced motion", () => {
    assert.ok(!uiCss.loadError, String(uiCss.loadError));
    assert.doesNotMatch(uiCss.UI_CSS, /@import|https?:\/\//, "no remote imports or assets");
    assert.match(uiCss.UI_CSS, /prefers-reduced-motion/);
    assert.match(uiCss.UI_CSS, /\.scn-toast/);
    assert.match(uiCss.UI_CSS, /\.scn-icon-cell--locked/);
    // 0.9.20: the grouped achievement list and its mount motion.
    assert.match(uiCss.UI_CSS, /\.scn-reveal/);
    assert.match(uiCss.UI_CSS, /\.scn-ach-row/);
    assert.match(uiCss.UI_CSS, /\.scn-ach-group/);
    assert.match(uiCss.UI_CSS, /\.scn-progress__fill/);
    assert.match(
        uiCss.UI_CSS,
        /prefers-reduced-motion[\s\S]*\.scn-reveal[\s\S]*animation: none/,
        "reduced motion must switch the achievement reveal off",
    );
    // 0.9.21: the rare treatment, the page hero and the redesigned shell.
    for (const selector of [
        ".scn-rare-row",
        ".scn-rare-shimmer",
        ".scn-rare-icon",
        ".scn-rare-badge",
        ".scn-summary-rare",
        ".scn-page-hero",
        ".scn-tabs",
        ".scn-page-panel",
        ".scn-service",
    ]) {
        assert.ok(uiCss.UI_CSS.includes(selector), "UI_CSS must define " + selector);
    }
    for (const keyframe of ["scn-rare-border", "scn-rare-pulse", "scn-rare-spin", "scn-rare-shimmer"]) {
        assert.ok(uiCss.UI_CSS.includes("@keyframes " + keyframe), "UI_CSS must define " + keyframe);
    }
    assert.match(uiCss.UI_CSS, /@property --scn-rare-angle/);
    assert.match(
        uiCss.UI_CSS,
        /prefers-reduced-motion[\s\S]*\.scn-rare-row::before[\s\S]*box-shadow: inset/,
        "reduced motion must keep a static gold outline instead of the moving border",
    );
    assert.match(uiCss.UI_CSS, /prefers-reduced-motion[\s\S]*\.scn-rare-icon--rays::after[\s\S]*display: none/);
    assert.match(uiCss.UI_CSS, /prefers-reduced-motion[\s\S]*\.scn-rare-shimmer[\s\S]*display: none/);
});

/** "#rrggbb" -> [r, g, b]. The palette rule is "the surfaces carry no hue". */
function channels(hex) {
    const value = String(hex).replace("#", "");
    return [0, 2, 4].map((offset) => parseInt(value.slice(offset, offset + 2), 16));
}

test("theme exposes the refreshed visual tokens", () => {
    assert.ok(!theme.loadError, String(theme.loadError));
    assert.equal(theme.GOLD, "#e4a74a");
    assert.equal(theme.RADIUS_CARD, "10px");
    assert.equal(theme.TYPE.title, 15);
    assert.match(theme.PROGRESS_GRADIENT, /^linear-gradient/);
    assert.equal(theme.progressPercent(3, 4), 75);
    assert.equal(theme.progressPercent(3, 0), 0);
});

test("the palette is neutral black and gold stays with the achievements", () => {
    assert.ok(!theme.loadError, String(theme.loadError));
    for (const token of ["ACCENT", "SURFACE", "SURFACE_RAISED", "SURFACE_DEEP", "MUTED"]) {
        const [red, green, blue] = channels(theme[token]);
        assert.equal(red, green, token + " must not carry a hue");
        assert.equal(green, blue, token + " must not carry a hue");
    }
    assert.equal(theme.GOLD, "#e4a74a", "achievement gold is the only hue in the palette");
    assert.match(theme.PROGRESS_GRADIENT, /e4a74a/);
    assert.doesNotMatch(theme.PROGRESS_GRADIENT, /66c0f4|9a7bd6/);
    assert.doesNotMatch(theme.SUMMARY_GRADIENT, /66c0f4|9a7bd6/);
});

test("the shared stylesheet no longer carries the Steam blue", () => {
    assert.ok(!uiCss.loadError, String(uiCss.loadError));
    assert.doesNotMatch(uiCss.UI_CSS, /66c0f4|102,\s*192,\s*244|9a7bd6/i);
    assert.ok(uiCss.UI_CSS.includes(theme.ACCENT), "UI_CSS must interpolate the theme accent");
});

test("steamHeaderImage builds a CDN url only for real AppIDs", () => {
    assert.equal(
        steam.steamHeaderImage(1771300),
        "https://cdn.akamai.steamstatic.com/steam/apps/1771300/header.jpg",
    );
    assert.equal(steam.steamHeaderImage(0), "");
    assert.equal(steam.steamHeaderImage(-5), "");
    assert.equal(steam.steamHeaderImage(1.5), "");
    assert.equal(steam.steamHeaderImage(null), "");
    assert.equal(steam.steamHeaderImage(undefined), "");
});

/* ------------------------------------------------------------------ */
/* plugin data root and copied progress (#27)                          */
/* ------------------------------------------------------------------ */

test("data_status normalises the plugin data root", async () => {
    resetCallables();
    setCallable("data_status", (args) => {
        assert.deepEqual(args, { payload: "{}" }, "the callable takes a JSON payload string");
        return JSON.stringify({
            ok: true,
            root: "C:/Users/x/AppData/Roaming/shcut-news",
            games: [
                { appid: 123, name: "Game A", bytes: 2048, updated: 1700000000, entries: 7 },
                { appid: 0, name: "broken", bytes: 99 },
                { appid: 456, name: "Game B", bytes: 1024 },
            ],
            total: 3072,
        });
    });
    const status = await exported(pluginData, "pluginDataStatus")();
    assert.equal(status.root, "C:/Users/x/AppData/Roaming/shcut-news");
    assert.equal(status.games.length, 2, "a row without a usable AppID is dropped");
    assert.deepEqual(status.games[0], { appid: 123, name: "Game A", bytes: 2048, updated: 1700000000, entries: 7 });
    assert.equal(status.games[1].updated, 0, "a missing date is 0, never today");
    assert.equal(status.total, 3072);
});

test("data_status sums the copies when the backend sends no total", async () => {
    resetCallables();
    setCallable("data_status", () =>
        JSON.stringify({
            ok: true,
            root: "C:/root",
            games: [
                { appid: 1, name: "A", bytes: 100 },
                { appid: 2, name: "B", bytes: 200 },
            ],
        }),
    );
    const status = await exported(pluginData, "pluginDataStatus")();
    assert.equal(status.total, 300);
    assert.equal(status.games[1].name, "B");

    resetCallables();
    assert.equal(
        await exported(pluginData, "pluginDataStatus")(),
        null,
        "a missing backend is null, not an empty root",
    );
});

test("data_clear and data_restore parse the backend answers", async () => {
    const clear = exported(pluginData, "clearPluginData");
    const restore = exported(pluginData, "restoreToGoldberg");
    resetCallables();
    let seen = null;
    setCallable("data_clear", (args) => {
        seen = JSON.parse(args.payload);
        return JSON.stringify({ ok: true, removed: 2, bytes: 4096 });
    });
    const cleared = await clear();
    assert.deepEqual(seen, {}, "clearing everything sends an empty payload");
    assert.equal(cleared.ok, true);
    assert.equal(cleared.removed, 2);
    assert.equal(cleared.bytes, 4096);
    await clear(123);
    assert.deepEqual(seen, { appid: 123 }, "one shortcut sends its AppID");

    setCallable("data_restore", (args) => {
        seen = JSON.parse(args.payload);
        return JSON.stringify({ ok: false, reason: "not-goldberg" });
    });
    const refused = await restore(123, 456);
    assert.deepEqual(seen, { appid: 123, steamAppId: 456 });
    assert.equal(refused.ok, false);
    assert.equal(refused.reason, "not-goldberg");

    setCallable("data_restore", (args) => {
        seen = JSON.parse(args.payload);
        return JSON.stringify({
            ok: true,
            entries: 7,
            path: "C:/x/achievements.json",
            backup: "C:/x/achievements.json.bak",
        });
    });
    const restored = await restore(123, 123);
    assert.deepEqual(seen, { appid: 123 }, "the same AppID twice is not sent twice");
    assert.equal(restored.ok, true);
    assert.equal(restored.entries, 7);
    assert.match(restored.backup, /\.bak$/);
});

test("a plugin copy is its own progress source", () => {
    const build = exported(model, "buildAchievements");
    const schema = {
        game: {
            availableGameStats: {
                achievements: [
                    { name: "A", displayName: "A" },
                    { name: "B", displayName: "B" },
                ],
            },
        },
    };
    const copy = {
        source: "plugin",
        entries: 2,
        earned: { A: { earned: true, time: 1700000000 } },
        cached: true,
        updated: 1700000100,
    };
    const fromCopy = build(schema, null, null, copy);
    assert.equal(fromCopy.progressSource, "plugin");
    assert.equal(fromCopy.achievements.find((row) => row.apiname === "A").unlocked, true);
    assert.equal(fromCopy.achievements.find((row) => row.apiname === "B").unlocked, false);

    const fromStore = build(schema, null, null, { ...copy, source: "goldberg", cached: false });
    assert.equal(fromStore.progressSource, "emulator", "the real store keeps the emulator label");
    // cached=true alone marks a copy, even when the backend forgets the name.
    assert.equal(build(schema, null, null, { ...copy, source: "gse" }).progressSource, "plugin");
});

test("emulator progress keeps the plugin-copy metadata", async () => {
    resetCallables();
    setCallable("read_emulator_achievements", () =>
        JSON.stringify({
            source: "plugin",
            entries: 1,
            earned: { A: { earned: true, time: 1700000000 } },
            cached: true,
            updated: 1700000100,
        }),
    );
    const result = await api.fetchEmulatorAchievements(123);
    assert.equal(result.error, null);
    assert.equal(result.data.source, "plugin");
    assert.equal(result.data.cached, true);
    assert.equal(result.data.updated, 1700000100);
    assert.equal(result.data.entries, 1);

    resetCallables();
    setCallable("read_emulator_achievements", () =>
        JSON.stringify({ source: "goldberg", entries: 1, earned: { A: { earned: true, time: 1 } } }),
    );
    const plain = await api.fetchEmulatorAchievements(123);
    assert.equal(plain.data.cached, undefined, "a real store is not a copy");
    assert.equal(plain.data.updated, undefined);
});

/* ------------------------------------------------------------------ */
/* backend: one timeout for every binding (#57)                        */
/* ------------------------------------------------------------------ */

test("a hanging backend callable answers a timeout failure instead of hanging (#57)", async () => {
    const backend = await load("../frontend/core/backend.ts");
    resetCallables();
    let calls = 0;
    setCallable("overlay_status", () => {
        calls += 1;
        return new Promise(() => {});
    });
    try {
        const started = Date.now();
        await assert.rejects(
            backend.overlay_status({ payload: "{}" }, 25),
            (error) => error instanceof Error && error.message.includes("did not answer within"),
            "a binding that never answers rejects with the timeout failure",
        );
        assert.ok(Date.now() - started < 2000, "the call is bounded by the timeout, not by the backend");
        assert.equal(calls, 1, "a timeout never retries the call");
        assert.equal(backend.CALL_TIMEOUT_MS, 15000, "the shipped bound is 15 s");
    } finally {
        resetCallables();
    }
});

test("a timed-out overlay status read is unknown, not a hang (#57)", async (t) => {
    installStorage();
    const overlayStatus = exported(overlay, "overlayStatus");
    resetCallables();
    let calls = 0;
    setCallable("overlay_status", () => {
        calls += 1;
        return new Promise(() => {});
    });
    t.mock.timers.enable({ apis: ["setTimeout"] });
    try {
        const pending = overlayStatus("C:/game/TestGame.exe");
        t.mock.timers.tick(15000);
        assert.equal(await pending, null, "a status read that timed out is unknown");
        assert.equal(calls, 1, "the timed-out read is not repeated");
    } finally {
        t.mock.timers.reset();
        resetCallables();
    }
});

/* ------------------------------------------------------------------ */
/* version-watch: bounded SteamDB passes (#54)                         */
/* ------------------------------------------------------------------ */

/** One SteamDB item, in the shape parsePatchNotes reads. */
const VERSION_FEED = [
    '<?xml version="1.0" encoding="utf-8"?>',
    '<rss version="2.0"><channel><title>SteamDB Patch Notes</title>',
    "<item>",
    '  <guid isPermaLink="false">build#27045800</guid>',
    "  <title>Game update for 1 December 2026</title>",
    "  <link>https://steamdb.info/patchnotes/27045800/</link>",
    "  <pubDate>Tue, 01 Dec 2026 00:59:55 +0000</pubDate>",
    "  <description>SteamDB Build 27045800</description>",
    "</item></channel></rss>",
].join("\n");

/** The appid= of every requested URL, in request order. */
function requestedAppIds(urls) {
    return urls.map((url) => Number(String(url).split("appid=")[1] ?? 0));
}

test("a version pass checks at most 25 records and the next pass starts with the rest (#54)", async () => {
    installStorage();
    const checkForUpdates = exported(versionWatch, "checkForUpdates");
    const saveMapping = exported(store, "saveMapping");
    resetCallables();
    assert.equal(versionWatch.MAX_RECORDS_PER_PASS, 25, "the shipped cap is 25 records");

    const versions = [];
    const mapping = {};
    for (let index = 1; index <= 30; index += 1) {
        const appid = 500000 + index;
        versions.push({ appid, label: "", buildId: "27000000", checkedAt: 1, notifiedBuild: "" });
        mapping[String(appid)] = {
            appid,
            steamAppId: 800000 + index,
            name: "Game " + index,
            source: "manual",
            confirmed: true,
        };
    }
    saveMapping(mapping);
    setCallable("version_list", () => JSON.stringify({ ok: true, versions }));
    const urls = [];
    setCallable("api_get", (args) => {
        urls.push(requestedUrl(args));
        return okEnvelope(VERSION_FEED);
    });

    try {
        await checkForUpdates();
        assert.equal(urls.length, 25, "the cap bounds one pass");
        const first = new Set(requestedAppIds(urls));
        assert.ok(!first.has(800030), "the tail of the list is left for the next pass");

        urls.length = 0;
        await checkForUpdates();
        assert.equal(urls.length, 25, "the next pass is bounded too");
        const second = new Set(requestedAppIds(urls));
        for (let index = 26; index <= 30; index += 1) {
            assert.ok(second.has(800000 + index), "a capped record is checked by the next pass: " + index);
        }
    } finally {
        resetCallables();
    }
});

test("a version pass answers at its deadline and leaves the rest for the next pass (#54)", async () => {
    installStorage();
    const checkForUpdates = exported(versionWatch, "checkForUpdates");
    const saveMapping = exported(store, "saveMapping");
    resetCallables();
    saveMapping({
        "600001": { appid: 600001, steamAppId: 900001, name: "Slow One", source: "manual", confirmed: true },
        "600002": { appid: 600002, steamAppId: 900002, name: "Slow Two", source: "manual", confirmed: true },
    });
    setCallable("version_list", () =>
        JSON.stringify({
            ok: true,
            versions: [
                { appid: 600001, label: "", buildId: "27000000", checkedAt: 1, notifiedBuild: "" },
                { appid: 600002, label: "", buildId: "27000000", checkedAt: 1, notifiedBuild: "" },
            ],
        }),
    );
    let release = null;
    const gate = new Promise((resolve) => {
        release = resolve;
    });
    let calls = 0;
    setCallable("api_get", async () => {
        calls += 1;
        await gate;
        return okEnvelope(VERSION_FEED);
    });

    try {
        const started = Date.now();
        const updates = await checkForUpdates({ deadlineMs: 40 });
        assert.deepEqual(updates, [], "a pass that hit its deadline invents no update");
        assert.ok(Date.now() - started < 2000, "the pass answers at the deadline instead of waiting for SteamDB");
        assert.equal(calls, 1, "the second record was not requested after the deadline");
    } finally {
        release();
        await new Promise((resolve) => setImmediate(resolve));
        resetCallables();
    }
});

test("one version pass requests each Steam AppID once for two saved shortcuts (#54)", async () => {
    installStorage();
    const checkForUpdates = exported(versionWatch, "checkForUpdates");
    const saveMapping = exported(store, "saveMapping");
    resetCallables();
    saveMapping({
        "700001": { appid: 700001, steamAppId: 910001, name: "Same Game", source: "manual", confirmed: true },
        "700002": { appid: 700002, steamAppId: 910001, name: "Same Game", source: "manual", confirmed: true },
    });
    setCallable("version_list", () =>
        JSON.stringify({
            ok: true,
            versions: [
                { appid: 700001, label: "", buildId: "27000000", checkedAt: 1, notifiedBuild: "" },
                { appid: 700002, label: "", buildId: "27000000", checkedAt: 1, notifiedBuild: "" },
            ],
        }),
    );
    const urls = [];
    setCallable("api_get", (args) => {
        urls.push(requestedUrl(args));
        return okEnvelope(VERSION_FEED);
    });

    try {
        const updates = await checkForUpdates();
        assert.equal(urls.length, 1, "the second record reuses the first answer");
        assert.equal(updates.length, 2, "both shortcuts still hear about the build");
        assert.deepEqual(updates.map((update) => update.appid).sort((left, right) => left - right), [700001, 700002]);
    } finally {
        resetCallables();
    }
});

test("a second version pass does not start while one is running (#54)", async () => {
    installStorage();
    const runVersionCheckOnce = exported(versionWatch, "runVersionCheckOnce");
    const saveMapping = exported(store, "saveMapping");
    resetCallables();
    saveMapping({ "710001": { appid: 710001, steamAppId: 920001, name: "Slow", source: "manual", confirmed: true } });
    let lists = 0;
    setCallable("version_list", () => {
        lists += 1;
        return JSON.stringify({
            ok: true,
            versions: [{ appid: 710001, label: "", buildId: "27000000", checkedAt: 1, notifiedBuild: "" }],
        });
    });
    let release = null;
    const gate = new Promise((resolve) => {
        release = resolve;
    });
    setCallable("api_get", async () => {
        await gate;
        return okEnvelope(VERSION_FEED);
    });
    setCallable("version_set", () => JSON.stringify({ ok: true }));

    try {
        const first = runVersionCheckOnce();
        await waitFor(() => lists === 1, "the first version pass");
        assert.equal(await runVersionCheckOnce(), 0, "an overlapping pass is skipped, not queued");
        assert.equal(lists, 1, "the skipped pass did not read the records");
        release();
        await first;
    } finally {
        resetCallables();
    }
});

/* ------------------------------------------------------------------ */
/* api: a timed-out request keeps the in-flight entry (#A2-22)          */
/* ------------------------------------------------------------------ */

test("a timed-out request is not restarted while the backend call is in flight (#A2-22)", async (t) => {
    const requestRaw = exported(api, "requestRaw");
    const url = "https://steamdb.info/api/PatchnotesRSS/?appid=990";
    resetCallables();
    let calls = 0;
    let release = null;
    const gate = new Promise((resolve) => {
        release = resolve;
    });
    setCallable("api_get", async () => {
        calls += 1;
        await gate;
        return okEnvelope("<rss/>");
    });
    t.mock.timers.enable({ apis: ["setTimeout"] });
    try {
        const first = requestRaw(url);
        t.mock.timers.tick(20000);
        const timedOut = await first;
        assert.equal(timedOut.error.kind, "network", "the first request times out");

        const retry = await requestRaw(url);
        assert.equal(retry.error.kind, "network", "the retry shares the timed-out answer");
        assert.equal(calls, 1, "a retry must not start a second backend call while the first is in flight");

        release();
        await gate;
        for (let i = 0; i < 10; i += 1) {
            await Promise.resolve();
        }
        const after = await requestRaw(url);
        assert.equal(after.error, null, "the entry is released once the backend settles");
        assert.equal(calls, 2, "the next request starts a fresh backend call");
    } finally {
        t.mock.timers.reset();
        resetCallables();
    }
});

/* ------------------------------------------------------------------ */
/* dom: placeholder scans follow DOM changes (#A2-23)                   */
/* ------------------------------------------------------------------ */

test("findPlaceholder skips the DOM scan until the document changes (#A2-23)", () => {
    const findPlaceholder = exported(dom, "findPlaceholder");
    let scans = 0;
    const doc = {
        documentElement: {},
        defaultView: null,
        URL: "https://steamcommunity.com/",
        querySelector: () => null,
        querySelectorAll: () => {
            scans += 1;
            return [];
        },
    };
    class FakeObserver {
        constructor(callback) {
            this.callback = callback;
            FakeObserver.last = this;
        }
        observe() {}
        disconnect() {}
    }
    const previous = globalThis.MutationObserver;
    globalThis.MutationObserver = FakeObserver;
    try {
        assert.equal(findPlaceholder(doc), null);
        assert.equal(findPlaceholder(doc), null);
        assert.equal(scans, 1, "an unchanged document is scanned once");
        FakeObserver.last.callback([]);
        assert.equal(findPlaceholder(doc), null);
        assert.equal(scans, 2, "a mutation asks for a fresh scan");
    } finally {
        if (previous === undefined) {
            delete globalThis.MutationObserver;
        } else {
            globalThis.MutationObserver = previous;
        }
    }
});

/* ------------------------------------------------------------------ */
/* steam-layout: negative lookup cache (#A2-25)                         */
/* ------------------------------------------------------------------ */

test("getSteamAchievementStyles reuses one empty answer inside the miss window (#A2-25)", () => {
    const getStyles = exported(layout, "getSteamAchievementStyles");
    const first = getStyles();
    const second = getStyles();
    assert.equal(first, second, "a miss is cached instead of rescanning for every render");
    assert.deepEqual(first, { section: {}, header: {}, achievement: {}, icon: {} });
    assert.ok(layout.STYLE_MISS_TTL_MS > 0, "the miss window is bounded");
});

/* ------------------------------------------------------------------ */
/* json: shared bridge-answer accessors (#A2-20)                        */
/* ------------------------------------------------------------------ */

test("json helpers normalise bridge answers without throwing (#A2-20)", () => {
    assert.deepEqual(jsonHelpers.parseObject('{"ok":true}'), { ok: true });
    assert.deepEqual(jsonHelpers.parseObject({ ok: false }), { ok: false });
    assert.equal(jsonHelpers.parseObject("not json"), null);
    assert.equal(jsonHelpers.parseObject("[1,2]"), null, "an array is not an object answer");
    assert.equal(jsonHelpers.parseObject(null), null);

    assert.equal(jsonHelpers.asText("x"), "x");
    assert.equal(jsonHelpers.asText(7), "");
    assert.equal(jsonHelpers.asNumber(3), 3);
    assert.equal(jsonHelpers.asNumber(-1), 0);
    assert.equal(jsonHelpers.asNumber(Number.NaN), 0);
    assert.equal(jsonHelpers.asNumber("3"), 0);
    assert.equal(jsonHelpers.asBool(true), true);
    assert.equal(jsonHelpers.asBool(1), false);
});


/* ------------------------------------------------------------------ */
/* card updates (#99)                                                 */
/* ------------------------------------------------------------------ */

test("cardUpdates prefers SteamDB notes and maps them to news rows", () => {
    const cardUpdates = exported(cardUpdatesModule, "cardUpdates");
    const notes = [
        { buildId: "27045800", title: "Patch 1.2", url: "https://steamdb.info/patchnotes/27045800/", date: 1700000000, image: "", summary: "Fixes" },
    ];
    const news = [
        { gid: "1", title: "Update 1.1", url: "u1", contents: "", date: 3, feedname: "steam", feedlabel: "Community" },
    ];
    const result = cardUpdates(notes, news);
    assert.equal(result.source, "steamdb");
    assert.equal(result.items.length, 1);
    assert.equal(result.items[0].gid, "build#27045800");
    assert.equal(result.items[0].url, "https://steamdb.info/patchnotes/27045800/");
});

test("cardUpdates falls back to the news feed filtered to patch notes", () => {
    const cardUpdates = exported(cardUpdatesModule, "cardUpdates");
    const news = [
        { gid: "1", title: "Update 1.1", url: "u1", contents: "", date: 3, feedname: "steam", feedlabel: "Community" },
        { gid: "2", title: "Giveaway", url: "u2", contents: "", date: 2, feedname: "steam", feedlabel: "Community" },
    ];
    const result = cardUpdates([], news);
    assert.equal(result.source, "news");
    assert.deepEqual(result.items.map((item) => item.title), ["Update 1.1"]);
});

test("cardUpdates answers an empty news list when nothing is available", () => {
    const cardUpdates = exported(cardUpdatesModule, "cardUpdates");
    const result = cardUpdates([], []);
    assert.equal(result.source, "news");
    assert.deepEqual(result.items, []);
});

/* ------------------------------------------------------------------ */
/* store news feed (#103)                                             */
/* ------------------------------------------------------------------ */

const EVENT_HASH = "abc123.png";
const EVENT_CAPSULE = "def456.png";

function storeEventsPayload() {
    return {
        events: [
            {
                gid: "509604049186719430",
                event_name: "Hotfix #36 Now Live!",
                event_type: 12,
                rtime32_start_time: 1774536120,
                jsondata: JSON.stringify({
                    localized_title_image: EVENT_HASH + ",,,,",
                    localized_capsule_image: EVENT_CAPSULE + ",,,,",
                    localized_subtitle: "Version Number: 4.1.1.7209685,,,,",
                }),
                announcement_body: { clanid: 35190511, body: "[p]Hello[/p]" },
            },
            {
                gid: "519731440617783386",
                event_name: "Community Update",
                event_type: 28,
                rtime32_start_time: 1774000000,
                jsondata: JSON.stringify({ localized_capsule_image: EVENT_CAPSULE + ",,,," }),
                announcement_body: { clanid: 35190511, body: "Hi" },
            },
            { gid: "skip", event_name: "", event_type: 12, announcement_body: {} },
        ],
    };
}

test("fetchStoreNews maps the store feed with pictures, kind and version", async () => {
    resetCallables();
    const seen = [];
    setCallable("api_get", async (args) => {
        seen.push(args.url);
        return okEnvelope(storeEventsPayload());
    });
    const items = await api.fetchStoreNews(1086940, "russian", 5);
    assert.equal(items.error, null);
    assert.equal(items.data.length, 2);
    assert.ok(seen[0].includes("/events/ajaxgetpartnereventspageable/"));
    assert.ok(seen[0].includes("appid=1086940"));
    assert.ok(seen[0].includes("count=5"));

    const update = items.data[0];
    assert.equal(update.gid, "509604049186719430");
    assert.equal(update.title, "Hotfix #36 Now Live!");
    assert.equal(update.kind, "update");
    assert.equal(update.version, "Version Number: 4.1.1.7209685");
    assert.equal(update.image, "https://clan.akamai.steamstatic.com/images/35190511/" + EVENT_HASH);
    assert.ok(update.url.includes("/news/app/1086940/view/509604049186719430"));

    const news = items.data[1];
    assert.equal(news.kind, "news");
    assert.equal(news.version, undefined);
    assert.equal(news.image, "https://clan.akamai.steamstatic.com/images/35190511/" + EVENT_CAPSULE);
});

test("fetchStoreNews falls back to the localized Steam feed when the store has no events", async () => {
    resetCallables();
    const seen = [];
    setCallable("api_get", async (args) => {
        seen.push(args.url);
        if (args.url.includes("/events/ajaxgetpartnereventspageable/")) {
            return okEnvelope({ events: [] });
        }
        return okEnvelope({ appnews: { newsitems: [{ gid: "1", title: "Fallback", url: "u", contents: "", date: 1, feedname: "steam", feedlabel: "Community" }] } });
    });
    const items = await api.fetchStoreNews(1086940, "english", 5);
    assert.equal(items.error, null);
    assert.equal(items.data.length, 1);
    assert.equal(items.data[0].title, "Fallback");
    assert.ok(seen.some((url) => url.includes("/ISteamNews/GetNewsForApp/")));
});

test("buildIdForLabel treats a numeric label as the build and a version as the latest build", () => {
    const buildIdForLabel = exported(versionModule, "buildIdForLabel");
    assert.equal(buildIdForLabel("22885603", "26790492", ""), "22885603");
    assert.equal(buildIdForLabel("1.5.26", "26790492", ""), "26790492");
    assert.equal(buildIdForLabel("", "", "11111111"), "11111111");
});

test("versionState reads a numeric label as the build the player runs", () => {
    const versionState = exported(versionModule, "versionState");
    const oldRecord = { appid: 1, label: "22885603", buildId: "26790492", checkedAt: 0, notifiedBuild: "" };
    assert.equal(versionState(oldRecord, "26790492"), "update");
    assert.equal(versionState({ ...oldRecord, label: "26790492" }, "26790492"), "current");
    assert.equal(versionState({ ...oldRecord, label: "1.5.26" }, "26790492"), "current");
});


test("clearApiCaches retries once when the bridge rejects the first call", async () => {
    resetCallables();
    let calls = 0;
    setCallable("cache_clear", async () => {
        calls += 1;
        if (calls === 1) {
            throw new Error("bridge is warming up");
        }
        return 0;
    });
    assert.equal(await api.clearApiCaches(), true);
    assert.equal(calls, 2);
});


/* ------------------------------------------------------------------ */
/* news date groups (#101)                                            */
/* ------------------------------------------------------------------ */

function newsItem(gid, date, title = "Post") {
    return { gid, title, url: "u" + gid, contents: "", date, feedname: "steam", feedlabel: "Community" };
}

test("groupNewsByDate keeps same-day posts together and splits the next day", () => {
    const groupNewsByDate = exported(newsGroupModule, "groupNewsByDate");
    const first = Date.UTC(2026, 10, 26, 10, 0, 0) / 1000;
    const second = Date.UTC(2026, 10, 26, 18, 0, 0) / 1000;
    const third = Date.UTC(2026, 10, 25, 12, 0, 0) / 1000;
    const groups = groupNewsByDate([newsItem("1", first), newsItem("2", second), newsItem("3", third)]);
    assert.equal(groups.length, 2);
    assert.deepEqual(groups[0].items.map((item) => item.gid), ["1", "2"]);
    assert.deepEqual(groups[1].items.map((item) => item.gid), ["3"]);
});

test("groupNewsByDate keeps the newest-first order and an empty list", () => {
    const groupNewsByDate = exported(newsGroupModule, "groupNewsByDate");
    const day = Date.UTC(2026, 10, 26, 10, 0, 0) / 1000;
    const groups = groupNewsByDate([newsItem("1", day), newsItem("2", day - 86400)]);
    assert.deepEqual(groups.map((group) => group.items[0].gid), ["1", "2"]);
    assert.deepEqual(groupNewsByDate([]), []);
});

test("groupNewsByDate gives unusable dates their own headerless group", () => {
    const groupNewsByDate = exported(newsGroupModule, "groupNewsByDate");
    const groups = groupNewsByDate([newsItem("1", 0), newsItem("2", 0)]);
    assert.equal(groups.length, 1);
    assert.equal(groups[0].key, "");
    assert.equal(groups[0].items.length, 2);
});


