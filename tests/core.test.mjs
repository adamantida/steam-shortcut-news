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

test("normalizeName turns sequel numerals into arabic numbers", () => {
    assert.equal(steam.normalizeName("Civilization V"), "civilization 5");
    assert.equal(steam.normalizeName("Final Fantasy XIV"), "final fantasy 14");
    assert.equal(steam.normalizeName("Kingdom Come: Deliverance II"), "kingdom come deliverance 2");
    assert.equal(steam.normalizeName("Civilization VI"), "civilization 6");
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
/* scoreName / pickBestMatch                                           */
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

test("pickBestMatch only compares store apps", () => {
    const items = [
        { id: 400, name: "Portal 2 - Demo", type: "app" },
        { id: 401, name: "Portal 2", type: "app" },
        { id: 402, name: "Portal 2 Soundtrack", type: "music" },
    ];
    const best = steam.pickBestMatch("Portal 2", items);
    assert.ok(best, "expected a match");
    assert.equal(best.id, 401);
    assert.equal(steam.pickBestMatch("Portal 2", [{ id: 402, name: "Portal 2 Soundtrack", type: "music" }]), null);
});

test("pickBestMatch returns null when nothing is convincing", () => {
    assert.equal(steam.pickBestMatch("Elden Ring", [{ id: 730, name: "Counter-Strike 2", type: "app" }]), null);
    assert.equal(steam.pickBestMatch("Portal 2", []), null);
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
        "buildAchievements must return { achievements, progressSource } (docs/CONTRACTS.md)",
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
    assert.ok(Math.abs(result.achievements[0].globalPercent - 42.5) < 1e-9);
});

test("buildAchievements: a missing player payload is not fake progress", () => {
    const result = buildProgress(SCHEMA, null, GLOBAL);
    assert.equal(result.progressSource, null);
    assert.equal(result.achievements.length, 2);
    assert.equal(result.achievements.filter((achievement) => achievement.unlocked).length, 0);
});

test("buildAchievements: no API key means no list to show", () => {
    const result = buildProgress(null, null, GLOBAL);
    assert.deepEqual(result.achievements, []);
    assert.equal(result.progressSource, null);
});

test("buildAchievements: empty emulator store is not progress", () => {
    const result = buildProgress(SCHEMA, PLAYER_REFUSED, GLOBAL, { source: "gse", entries: 0, earned: {} });
    assert.equal(result.progressSource, null);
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
