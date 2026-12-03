/**
 * Behaviour tests for the local emulator schema (frontend/core/local-schema.ts, #115)
 * and its fallback in loadAchievementsFor.
 *
 * Run with: node --test tests/local-schema.test.mjs    (Node 24+, type stripping)
 *
 * Every backend answer is a setCallable() fake; nothing touches a real game folder.
 */
import test from "node:test";
import assert from "node:assert/strict";

import { resetCallables, setCallable } from "./helpers/steambrew-stub.mjs";

const local = await import("../frontend/core/local-schema.ts");
const resolve = await import("../frontend/core/resolve.ts");

const HASH = "0c27fbf04f8444121a775f4139bb4c409dc43b4e";
const GRAY = "bac556a41735e89005e4aa05c7455ab3563b52bd";

function config(overrides = {}) {
    return {
        apiKey: "",
        language: "russian",
        autoResolve: true,
        showHiddenAchievements: true,
        readEmulatorStores: true,
        showUnlockToasts: true,
        toastSound: true,
        ...overrides,
    };
}

function schemaAnswer(overrides = {}) {
    return JSON.stringify({
        ok: true,
        path: "D:\\Games\\Chef\\Chef RPG_Data\\Plugins\\x86_64\\steam_settings\\achievements.json",
        settingsDir: "D:\\Games\\Chef\\Chef RPG_Data\\Plugins\\x86_64\\steam_settings",
        count: 2,
        mtime: 1789457096,
        achievements: [
            {
                name: "ACH_1",
                displayName: "The Beginnings",
                description: "Complete Story Act 1.",
                hidden: false,
                icon: `images/${HASH}.jpg`,
                icongray: `images/${GRAY}.jpg`,
            },
            {
                name: "ACH_2",
                displayName: "Hidden One",
                description: "",
                hidden: true,
                icon: `achievement_images/${HASH}.png`,
                icongray: "",
            },
        ],
        ...overrides,
    });
}

test("localIconUrl maps the schema hash onto the public CDN", () => {
    assert.equal(
        local.localIconUrl(`images/${HASH}.jpg`, 1796790),
        `https://shared.fastly.steamstatic.com/community_assets/images/apps/1796790/${HASH}.jpg`,
    );
    assert.equal(
        local.localIconUrl(`achievement_images/${HASH}.PNG`, 1796790),
        `https://shared.fastly.steamstatic.com/community_assets/images/apps/1796790/${HASH}.png`,
    );
});

test("localIconUrl refuses paths that are not a known hash", () => {
    assert.equal(local.localIconUrl("", 1796790), "");
    assert.equal(local.localIconUrl("images/short.jpg", 1796790), "");
    assert.equal(local.localIconUrl("other/" + HASH + ".jpg", 1796790), "");
    assert.equal(local.localIconUrl(`images/${HASH}.jpg`, 0), "");
    assert.equal(local.localIconUrl(`images/${HASH}.jpg`, -1), "");
});

test("fetchLocalSchema parses the backend answer", async () => {
    resetCallables();
    setCallable("read_local_schema", () => schemaAnswer());
    const schema = await local.fetchLocalSchema("D:\\Games\\Chef\\Chef RPG.exe");
    assert.ok(schema);
    assert.equal(schema.count, 2);
    assert.equal(schema.achievements.length, 2);
    assert.equal(schema.achievements[0].name, "ACH_1");
    assert.equal(schema.achievements[1].hidden, true);
    assert.equal(schema.settingsDir.includes("steam_settings"), true);
});

test("fetchLocalSchema answers null for a refusal, bad JSON or an empty list", async () => {
    resetCallables();
    setCallable("read_local_schema", () => JSON.stringify({ ok: false, reason: "no-schema" }));
    assert.equal(await local.fetchLocalSchema("D:\\Games\\Chef\\Chef RPG.exe"), null);

    setCallable("read_local_schema", () => "not json");
    assert.equal(await local.fetchLocalSchema("D:\\Games\\Chef\\Chef RPG.exe"), null);

    setCallable("read_local_schema", () => JSON.stringify({ ok: true, achievements: [] }));
    assert.equal(await local.fetchLocalSchema("D:\\Games\\Chef\\Chef RPG.exe"), null);

    setCallable("read_local_schema", () => {
        throw new Error("bridge down");
    });
    assert.equal(await local.fetchLocalSchema("D:\\Games\\Chef\\Chef RPG.exe"), null);
    assert.equal(await local.fetchLocalSchema("   "), null);
});

test("localSchemaPayload keeps names, hidden and CDN icons", () => {
    const payload = local.localSchemaPayload(
        {
            path: "",
            settingsDir: "",
            count: 2,
            mtime: 0,
            achievements: [
                { name: "ACH_1", displayName: "One", description: "First", hidden: false, icon: `images/${HASH}.jpg`, icongray: "" },
                { name: "ACH_2", displayName: "Two", description: "", hidden: true, icon: "", icongray: "" },
            ],
        },
        1796790,
    );
    const rows = payload.game.availableGameStats.achievements;
    assert.equal(rows.length, 2);
    assert.equal(rows[0].hidden, 0);
    assert.equal(rows[1].hidden, 1);
    assert.equal(rows[0].icon, `https://shared.fastly.steamstatic.com/community_assets/images/apps/1796790/${HASH}.jpg`);
});

test("loadAchievementsFor lists the local schema without an API key", async () => {
    resetCallables();
    setCallable("read_local_schema", () => schemaAnswer());
    setCallable("read_emulator_achievements", () =>
        JSON.stringify({ source: "", entries: 0, earned: {}, sources: [] }),
    );

    const view = await resolve.loadAchievementsFor(1796790, config(), 3675982671, "D:\\Games\\Chef\\Chef RPG.exe");
    assert.equal(view.hasApiKey, false);
    assert.equal(view.localSchema, true);
    assert.equal(view.achievements.length, 2);
    assert.equal(view.progressSource, null);
    assert.equal(view.achievements[0].unlocked, null);
    assert.equal(view.achievements[0].displayName, "The Beginnings");
    assert.ok(view.achievements[0].icon.startsWith("https://shared.fastly.steamstatic.com/"));
});

test("loadAchievementsFor keeps emulator progress next to the local schema", async () => {
    resetCallables();
    setCallable("read_local_schema", () => schemaAnswer());
    setCallable("read_emulator_achievements", (args) => {
        const appid = Number(args.appid);
        if (appid === 1796790) {
            return JSON.stringify({
                source: "gse",
                entries: 1,
                earned: { ACH_1: { earned: true, time: 1796263000 } },
                sources: ["gse"],
            });
        }
        return JSON.stringify({ source: "", entries: 0, earned: {}, sources: [] });
    });

    const view = await resolve.loadAchievementsFor(1796790, config(), 3675982671, "D:\\Games\\Chef\\Chef RPG.exe");
    assert.equal(view.localSchema, true);
    assert.equal(view.progressSource, "emulator");
    assert.equal(view.achievements[0].unlocked, true);
    assert.equal(view.achievements[0].unlockTime, 1796263000);
    assert.equal(view.achievements[1].unlocked, false);
});

test("loadAchievementsFor still shows the no-key card without a local schema", async () => {
    resetCallables();
    setCallable("read_local_schema", () => JSON.stringify({ ok: false, reason: "no-emulator" }));
    setCallable("read_emulator_achievements", () =>
        JSON.stringify({ source: "", entries: 0, earned: {}, sources: [] }),
    );

    const view = await resolve.loadAchievementsFor(1796790, config(), 3675982671, "D:\\Games\\Chef\\Chef RPG.exe");
    assert.equal(view.hasApiKey, false);
    assert.equal(view.localSchema, false);
    assert.equal(view.achievements.length, 0);
});
