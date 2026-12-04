/**
 * Contract tests for the single EN/RU dictionary (frontend/core/strings.ts).
 *
 * Run with: node --test tests/strings.test.mjs    (Node 24+, type stripping)
 *
 * strings.ts imports only types, so it loads with plain type stripping: no
 * bundler and no test loader are needed for these checks.
 */
import test from "node:test";
import assert from "node:assert/strict";

import * as strings from "../frontend/core/strings.ts";

const EN = strings.uiStrings("english");
const RU = strings.uiStrings("russian");

/** Static text that is identical in both languages on purpose: brand names only. */
const BRAND_ALLOWLIST = new Set(["pluginTitle"]);

/**
 * Formatters whose sample output is locale-neutral on purpose: Steam brands and
 * the "Steam: name (AppID n)" notation do not change between EN and RU.
 */
const FUNCTION_ALLOWLIST = new Set(["sourceLabel", "mappingSummary"]);

/** One argument list per formatter field; a missing entry fails the test. */
const SAMPLES = {
    unlocked: [3, 10, 30],
    allUnlocked: [10],
    rare: [2],
    local: ["GSE"],
    ofPlayers: [12.5],
    unlockedOn: ["2024-01-02"],
    otherStores: [["GSE", "RUNE"]],
    progressFromEmulator: ["GSE"],
    progressReadFromEmulator: ["GSE"],
    fixConfirmBody: ["C:/tmp/schema.json", 12],
    fixRuneManaged: ["RUNE"],
    fixRuneEmpty: ["RUNE"],
    fixDone: [12],
    overlaySavesFound: ["RUNE", 4],
    overlaySavesCopied: [4],
    overlayAchievementsFound: ["RUNE", 11],
    overlayAchievementsCopied: [11],
    overlayIconsCount: [12, 30],
    keyWorks: [42],
    clientReports: ["russian"],
    cardNewsTitle: ["Game"],
    cardNoMatchTitle: ["Game"],
    mappingSummary: ["Game", 2054970],
    manualVerifyFailed: [2054970, "not found"],
    manualGated: [2054970],
    manualNotGame: [2054970, "dlc"],
    manualMatched: ["Game"],
    rescanFound: [3],
    remainingAchievements: [3],
    failureText: [{ kind: "auth", status: 401, message: "" }],
    ownedText: [false, "emulator"],
    progressSummary: ["emulator", 3, 10],
    sourceLabel: ["gse"],
    emulatorBadgeText: ["gse"],
    date: [1700000000],
    dateTime: [1700000000],
    achievementsGroupEarned: [25],
    achievementsGroupLocked: [119],
    achievementsGroupAll: [144],
    achievementsShowAll: [7],
    pageGamesCount: [12],
    plural: [3, "one", "few", "many"],
    soundFolder: ["C:/Users/x/AppData/Roaming/shcut-news/sounds"],
    soundSelected: ["default.wav"],
    dataRoot: ["C:/Users/x/AppData/Roaming/shcut-news"],
    dataTotal: ["1.5 MB", 3],
    dataCleared: [2, "1.5 MB"],
    dataRestore: ["GSE"],
    dataRestoreHint: ["Goldberg"],
    dataRestored: [7],
    dataRestoreFailed: ["no-copy"],
    pluginCopyUpdated: ["2024-01-02"],
    bytes: [1536],
    versionLatest: ["27045800", "2026-12-01"],
    versionUpdateBanner: ["27045800"],
    updateToastTitle: ["Game"],
    updateToastBuild: ["27045800"],
    bulkOverlayProgress: ["install", 3, 12],
    bulkOverlaySummary: ["install", 3, 1, 2, ["Game A", "Game B"]],
    toastQueued: [2],
    manualConfirmBody: ["Game", 2054970],
    updateBuild: ["26543859"],
    dateGroup: [1700000000],
};

function staticKeys(table) {
    return Object.keys(table).filter((key) => typeof table[key] !== "function");
}

function functionKeys(table) {
    return Object.keys(table).filter((key) => typeof table[key] === "function");
}

/** Recursive key/type parity so a nested addition cannot drift between EN and RU. */
function compareShape(en, ru, path) {
    assert.deepEqual(
        Object.keys(en).sort(),
        Object.keys(ru).sort(),
        "EN and RU must expose the same keys at " + path,
    );
    for (const key of Object.keys(en)) {
        const enValue = en[key];
        const ruValue = ru[key];
        assert.equal(typeof enValue, typeof ruValue, "field type differs at " + path + "." + key);
        if (enValue && typeof enValue === "object" && !Array.isArray(enValue)) {
            compareShape(enValue, ruValue, path + "." + key);
        }
    }
}

test("EN and RU tables expose the same keys and field types", () => {
    compareShape(EN, RU, "UiStrings");
    assert.ok(staticKeys(EN).length > 100, "the dictionary should cover every surface");
    assert.ok(functionKeys(EN).length >= 25, "the dictionary should expose the bound formatters");
});

test("every static label is present, non-empty and translated", () => {
    for (const key of staticKeys(EN)) {
        assert.equal(typeof EN[key], "string", key + " must be a string");
        assert.ok(EN[key].length > 0, key + " must not be empty in EN");
        assert.ok(RU[key].length > 0, key + " must not be empty in RU");
        if (!BRAND_ALLOWLIST.has(key)) {
            assert.notEqual(RU[key], EN[key], key + " must be translated (add it to BRAND_ALLOWLIST only for brands)");
            assert.match(RU[key], /[\u0400-\u04ff]/, key + " must contain Russian text");
        }
    }
});

test("every formatter is callable, non-empty and translated in both languages", () => {
    for (const key of functionKeys(EN)) {
        assert.ok(Object.prototype.hasOwnProperty.call(SAMPLES, key), "add sample arguments for new formatter " + key);
        const args = SAMPLES[key];
        const enValue = EN[key](...args);
        const ruValue = RU[key](...args);
        if (key === "ownedText" && args[0] === true) {
            continue;
        }
        assert.equal(typeof enValue, "string", key + " must return a string for the sample arguments");
        assert.equal(typeof ruValue, "string", key + " must return a string for the sample arguments");
        assert.ok(enValue.length > 0, key + " must return text in EN");
        assert.ok(ruValue.length > 0, key + " must return text in RU");
        if (!FUNCTION_ALLOWLIST.has(key)) {
            assert.notEqual(ruValue, enValue, key + " must be localized (allowlist only brand-neutral output)");
        }
    }
    for (const key of Object.keys(SAMPLES)) {
        assert.ok(functionKeys(EN).includes(key), "stale sample for a field that is not a formatter: " + key);
    }
});

test("uiStrings falls back to English and keeps a stable table per language", () => {
    for (const language of [undefined, null, "", "german", "english", "English", "en", "schinese", "rune"]) {
        assert.equal(strings.uiStrings(language), EN, "unsupported language should fall back to EN: " + String(language));
    }
    for (const language of ["russian", "ru", "ru-RU", "RU_ru", " Russian "]) {
        assert.equal(strings.uiStrings(language), RU, "Russian should select the RU table: " + String(language));
    }
    assert.equal(strings.uiStrings("english"), strings.uiStrings("german"), "the EN table must be a stable object");
    assert.equal(strings.uiStrings("russian"), strings.uiStrings("ru-RU"), "the RU table must be a stable object");
});

test("language helpers pick the right locale", () => {
    assert.equal(strings.localeFor("russian"), "ru-RU");
    assert.equal(strings.localeFor("ru-RU"), "ru-RU");
    assert.equal(strings.localeFor("german"), "en-US");
    assert.equal(strings.localeFor(undefined), "en-US");
    assert.equal(strings.isRussianLanguage("russian"), true);
    assert.equal(strings.isRussianLanguage("ru"), true);
    assert.equal(strings.isRussianLanguage("rune"), false);
    assert.equal(strings.isRussianLanguage("german"), false);
});

test("achievementPanelStrings keeps its shape and is backed by the same tables", () => {
    const panelEn = strings.achievementPanelStrings("english");
    const panelRu = strings.achievementPanelStrings("russian");
    assert.deepEqual(Object.keys(panelEn).sort(), Object.keys(panelRu).sort(), "panel labels must have EN/RU parity");
    assert.equal(panelEn, strings.achievementPanelStrings("german"), "the EN panel table must be stable");
    assert.equal(panelRu, strings.achievementPanelStrings("ru"), "the RU panel table must be stable");
    assert.equal(panelEn.title, EN.title);
    assert.equal(panelEn.loading, EN.loadingAchievements);
    assert.equal(panelEn.hidden, EN.hiddenAchievement);
    assert.equal(panelEn.noKey, EN.noKey);
    assert.equal(panelEn.fixCancel, EN.fixCancel);
    assert.equal(panelRu.title, RU.title);
    assert.equal(panelRu.loading, RU.loadingAchievements);
    assert.notEqual(panelRu.title, panelEn.title);
    assert.notEqual(panelRu.toastUnlocked, panelEn.toastUnlocked);
    for (const key of Object.keys(panelEn)) {
        const value = panelEn[key];
        if (typeof value === "string") {
            assert.ok(panelRu[key].length > 0, "panel RU label must not be empty: " + key);
        }
    }
});

test("failureText covers every failure kind without leaking backend reason words", () => {
    const kinds = [
        "auth",
        "privacy",
        "rate",
        "server",
        "network",
        "http",
        "parse",
        "no-context",
        "invalid-url",
        "internal",
        "not-allowed",
    ];
    for (const kind of kinds) {
        const failure = { kind, status: 0, message: "" };
        const enText = EN.failureText(failure);
        const ruText = RU.failureText(failure);
        assert.ok(enText.length > 0, "EN failure text for " + kind);
        assert.ok(ruText.length > 0, "RU failure text for " + kind);
        assert.notEqual(ruText, enText, "failure text must be localized: " + kind);
        assert.doesNotMatch(enText, /invalid_url|not_allowed|forbidden|not_found/i, "no raw backend reason words: " + kind);
    }
    // A raw Steam body is the most honest text for http failures: never replace it.
    const body = "Steam is refusing that address";
    assert.equal(EN.failureText({ kind: "http", status: 403, message: body }), body);
    assert.equal(RU.failureText({ kind: "http", status: 403, message: body }), body);
    assert.ok(EN.failureText({ kind: "http", status: 403, message: "" }).length > 0, "http needs a fallback");
    assert.equal(EN.failureText(null), "");
    assert.equal(RU.failureText(undefined), "");
    // Unknown future kinds fall back to the message and then to a generic line.
    assert.equal(EN.failureText({ kind: "unknown-kind", status: 0, message: "custom" }), "custom");
    assert.ok(EN.failureText({ kind: "unknown-kind", status: 0, message: "" }).length > 0);
});

test("#23 ownership text is source-aware above local progress", () => {
    assert.equal(EN.ownedText(true), null, "an owned game needs no note");
    assert.equal(RU.ownedText(true, "emulator"), null, "an owned game needs no note");

    const enSteam = EN.ownedText(false, "steam");
    const enEmulator = EN.ownedText(false, "emulator");
    const ruSteam = RU.ownedText(false, "steam");
    const ruEmulator = RU.ownedText(false, "emulator");

    assert.equal(typeof enSteam, "string");
    assert.equal(typeof enEmulator, "string");
    assert.notEqual(enEmulator, enSteam, "emulator progress must not repeat the Steam-library sentence");
    assert.doesNotMatch(enEmulator, /this account has no progress/i, "must not contradict local progress");
    assert.match(enEmulator, /Steam has no progress/i, "states that Steam itself has no progress");
    assert.doesNotMatch(ruEmulator, /прогресса для этого аккаунта нет/i, "must not contradict local progress");
    assert.match(ruEmulator, /прогресса Steam/i, "states that Steam itself has no progress");

    assert.ok(EN.ownedText(null).length > 0, "unknown ownership must be explained");
    assert.ok(RU.ownedText(null, null).length > 0, "unknown ownership must be explained");
});

test("progressSummary never invents progress", () => {
    assert.equal(EN.progressSummary(null, 0, 10), EN.listOnly);
    assert.equal(RU.progressSummary(null, 0, 10), RU.listOnly);
    assert.equal(EN.progressSummary("emulator", 3, 0), "", "no total means no summary");
    assert.equal(EN.progressSummary("emulator", 3, 10), "3 of 10 unlocked locally");
    assert.equal(EN.progressSummary("steam", 3, 10), "3 of 10 unlocked");
    assert.equal(RU.progressSummary("emulator", 3, 10), "3 из 10 открыто локально");
    assert.match(RU.progressSummary("emulator", 3, 10), /локально/);
    assert.doesNotMatch(EN.progressSummary("steam", 3, 10), /locally/);
});

test("a plugin copy is labelled as a copy, never as the emulator store", () => {
    assert.equal(EN.progressSummary("plugin", 3, 10), "3 of 10 unlocked from the plugin copy");
    assert.match(RU.progressSummary("plugin", 3, 10), /копии плагина/);
    assert.notEqual(
        EN.progressSummary("plugin", 3, 10),
        EN.progressSummary("emulator", 3, 10),
        "a copy must not read like the store itself",
    );

    const enOwned = EN.ownedText(false, "plugin");
    assert.match(enOwned, /plugin's own copy/i);
    assert.doesNotMatch(enOwned, /local store/i, "a copy is not a local store");
    assert.match(RU.ownedText(false, "plugin"), /копии плагина/);

    assert.equal(EN.sourceLabel("plugin"), "plugin copy");
    assert.equal(RU.sourceLabel("plugin"), "копия плагина");
    assert.notEqual(EN.pluginCopyBadge, RU.pluginCopyBadge);
    assert.equal(EN.pluginCopyUpdated("2024-01-02"), "saved 2024-01-02");
    assert.match(RU.pluginCopyUpdated("2024-01-02"), /^сохранено /);
});

test("the sound library strings describe a folder, not an upload", () => {
    assert.equal(EN.soundFolder("C:/sounds"), "Folder: C:/sounds");
    assert.equal(RU.soundFolder("C:/sounds"), "Папка: C:/sounds");
    assert.equal(EN.soundSelected("default.wav"), "Selected: default.wav");
    assert.match(RU.soundSelected("default.wav"), /^Выбран: /);
    assert.match(EN.soundListEmpty, /\.wav/i);
    assert.match(RU.soundListEmpty, /\.wav/i);
    assert.notEqual(EN.soundRefresh, RU.soundRefresh);
    assert.notEqual(EN.soundSelectFailed, RU.soundSelectFailed);
    assert.notEqual(EN.soundNotFound, RU.soundNotFound);
    assert.notEqual(EN.soundDefaultPreset, RU.soundDefaultPreset);
    assert.equal("soundChoose" in EN, false, "the upload action is gone");
    assert.equal("soundTooBig" in EN, false);
    assert.equal("soundNotWav" in EN, false);
    assert.equal("soundReadFailed" in EN, false);
    assert.equal("soundWriteFailed" in EN, false);
    assert.equal("soundCustomLabel" in EN, false);
});

test("strings no component rendered are gone", () => {
    // A3-10: these three labels existed in both tables but no surface read them.
    for (const key of ["allNews", "unknownGame", "fixNoExe"]) {
        assert.equal(key in EN, false, key + " must not come back to EN");
        assert.equal(key in RU, false, key + " must not come back to RU");
    }
    assert.equal("fixNoExe" in strings.achievementPanelStrings("english"), false, "the panel subset lost fixNoExe too");
});

test("a queued toast says how many are waiting", () => {
    // A3-13: the visible "+N" is aria-hidden; this text is what a reader announces.
    assert.equal(EN.toastQueued(1), "1 more notification waiting");
    assert.equal(EN.toastQueued(3), "3 more notifications waiting");
    assert.match(RU.toastQueued(3), /3/);
    assert.match(RU.toastQueued(3), /очеред/);
});

test("the key notice names the storage and the only host the key is sent to", () => {
    // A2-9: the UI must say where the key lives and that it leaves only for Steam.
    assert.match(EN.apiKeyStorage, /unencrypted/i);
    assert.match(EN.apiKeyStorage, /local storage/i);
    assert.match(EN.apiKeyStorage, /api\.steampowered\.com/);
    assert.match(RU.apiKeyStorage, /без шифрования/);
    assert.match(RU.apiKeyStorage, /локальном хранилище/);
    assert.match(RU.apiKeyStorage, /api\.steampowered\.com/);
    assert.doesNotMatch(EN.apiKeyStorage.replace(/unencrypted/gi, ""), /encrypted/i, "must not claim the key is encrypted");
});

test("a refused config write is reported instead of claiming the setting applied", () => {
    // A2-2: the settings panel says the write failed; it does not reuse a success line.
    assert.match(EN.configSaveFailed, /could not be saved/i);
    assert.match(RU.configSaveFailed, /Не удалось сохранить/);
    assert.notEqual(EN.configSaveFailed, EN.settingsReset);
    assert.notEqual(RU.configSaveFailed, RU.settingsReset);
});

test("update strings name the build without borrowing the achievement wording", () => {
    assert.equal(EN.updateToastTitle("Game"), "Game: an update is available");
    assert.equal(RU.updateToastTitle("Игра"), "Игра: доступно обновление");
    assert.equal(EN.updateToastBuild("27045800"), "New build 27045800");
    assert.match(RU.updateToastBuild("27045800"), /сборка/);

    assert.equal(EN.versionLatest("27045800", "2026-12-01"), "Latest: build 27045800 · 2026-12-01");
    assert.equal(EN.versionLatest("27045800", ""), "Latest: build 27045800", "no dangling separator without a date");
    assert.match(RU.versionUpdateBanner("27045800"), /обновление/);
    assert.match(EN.versionUpdateBanner("27045800"), /27045800/);

    assert.notEqual(EN.versionLabel, RU.versionLabel);
    assert.notEqual(EN.versionNotSet, RU.versionNotSet);
    assert.notEqual(EN.updatesSourceSteamDb, RU.updatesSourceSteamDb);
    assert.notEqual(EN.versionNoData, RU.versionNoData);
    assert.notEqual(EN.patchNotesEmpty, RU.patchNotesEmpty);
    assert.notEqual(EN.updatesBadge, RU.updatesBadge);
});

test("byte sizes follow the language", () => {
    assert.equal(EN.bytes(0), "0 B");
    assert.equal(EN.bytes(1536), "1.5 KB");
    assert.equal(EN.bytes(2 * 1024 * 1024), "2 MB");
    assert.equal(RU.bytes(1536), "1,5 КБ", "RU uses a comma and Cyrillic units");
    assert.equal(RU.bytes(2 * 1024 * 1024), "2 МБ");
    assert.equal(EN.bytes(1048570), "1 MB", "rounding into 1024 KB must promote to MB");
    assert.equal(RU.bytes(1048570), "1 МБ");
    assert.equal(EN.bytes(1073741823), "1 GB", "rounding into 1024 MB must promote to GB");
    assert.equal(RU.bytes(1073741823), "1 ГБ");
    assert.equal(EN.bytes(1023), "1023 B", "a plain byte count keeps its unit");
    assert.equal(EN.bytes(Number.NaN), "0 B", "an unusable size is not invented");
    assert.equal(strings.formatBytes(1536, "russian"), RU.bytes(1536));
    assert.equal(strings.formatBytes(1536, "english"), EN.bytes(1536));
});

test("the restore label names the running emulator", () => {
    assert.equal(strings.emulatorLabel("gse"), "GSE");
    assert.equal(strings.emulatorLabel("GOLDBERG"), "Goldberg");
    assert.equal(strings.emulatorLabel("rune"), "GSE/Goldberg");
    assert.equal(strings.emulatorLabel(""), "GSE/Goldberg");
    assert.match(EN.dataRestore("GSE"), /GSE/);
    assert.match(RU.dataRestore("Goldberg"), /Goldberg/);
    assert.match(EN.dataRestoreHint("GSE"), /GSE/);
    assert.match(RU.dataRestoreHint("Goldberg"), /Goldberg/);
});

test("restore failures are explained, never echoed as backend codes", () => {
    for (const reason of ["no-copy", "not-goldberg", "write-failed", "something-new"]) {
        const enText = EN.dataRestoreFailed(reason);
        const ruText = RU.dataRestoreFailed(reason);
        assert.ok(enText.length > 0, "EN text for " + reason);
        assert.ok(ruText.length > 0, "RU text for " + reason);
        assert.notEqual(ruText, enText, "restore failures must be localized: " + reason);
        assert.doesNotMatch(enText, /no-copy|not-goldberg|write-failed/, "no raw reason words: " + reason);
    }
    assert.match(EN.dataRestoreFailed("no-copy"), /copy/i);
    assert.match(RU.dataRestoreFailed("no-copy"), /копи/i);
});

test("plural implements Russian 1 / 2-4 / 5+ and English singular/plural", () => {
    const ru = (count) => RU.plural(count, "ярлык", "ярлыка", "ярлыков");
    assert.equal(ru(1), "ярлык");
    assert.equal(ru(21), "ярлык");
    assert.equal(ru(101), "ярлык");
    assert.equal(ru(1001), "ярлык");
    assert.equal(ru(2), "ярлыка");
    assert.equal(ru(3), "ярлыка");
    assert.equal(ru(4), "ярлыка");
    assert.equal(ru(22), "ярлыка");
    assert.equal(ru(23), "ярлыка");
    assert.equal(ru(0), "ярлыков");
    assert.equal(ru(5), "ярлыков");
    assert.equal(ru(10), "ярлыков");
    assert.equal(ru(11), "ярлыков");
    assert.equal(ru(12), "ярлыков");
    assert.equal(ru(13), "ярлыков");
    assert.equal(ru(14), "ярлыков");
    assert.equal(ru(20), "ярлыков");
    assert.equal(ru(25), "ярлыков");
    assert.equal(ru(111), "ярлыков");
    assert.equal(ru(112), "ярлыков");

    assert.equal(EN.plural(1, "game", "games", "games"), "game");
    assert.equal(EN.plural(0, "game", "games", "games"), "games");
    assert.equal(EN.plural(2, "game", "games", "games"), "games");
    assert.equal(EN.plural(21, "game", "games", "games"), "games");
    assert.equal(EN.plural(1.9, "game", "games", "games"), "game", "counts are truncated first");

    // The module-level helper and the bound field must agree.
    assert.equal(strings.plural(3, "russian", "ярлык", "ярлыка", "ярлыков"), ru(3));
    assert.equal(strings.plural(3, "english", "game", "games", "games"), EN.plural(3, "game", "games", "games"));
});

test("date formatting follows the client language locale", () => {
    const unix = Date.UTC(2023, 2, 5, 12, 0, 0) / 1000;
    const enDate = EN.date(unix);
    const ruDate = RU.date(unix);
    assert.equal(enDate, new Date(unix * 1000).toLocaleDateString("en-US"));
    assert.equal(ruDate, new Date(unix * 1000).toLocaleDateString("ru-RU"));
    assert.match(enDate, /^\d{1,2}\/\d{1,2}\/\d{4}$/);
    assert.match(ruDate, /^\d{2}\.\d{2}\.\d{4}$/);
    assert.notEqual(enDate, ruDate);
    assert.equal(EN.date(0), "");
    assert.equal(RU.date(Number.NaN), "");
    assert.equal(strings.localizedDate(unix, "russian"), ruDate);
    assert.equal(strings.localizedDate(unix, "german"), enDate);
    assert.match(strings.localizedDateTime(unix, "russian"), /^\d{2}\.\d{2}\.\d{4}, \d{2}:\d{2}:\d{2}$/);

    // The achievement rows print date and time without seconds, like Steam.
    const unlockEn = strings.localizedUnlockTime(unix, "english");
    const unlockRu = strings.localizedUnlockTime(unix, "russian");
    assert.equal(
        unlockEn,
        new Date(unix * 1000).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" }),
    );
    assert.equal(
        unlockRu,
        new Date(unix * 1000).toLocaleString("ru-RU", { dateStyle: "medium", timeStyle: "short" }),
    );
    assert.notEqual(unlockEn, unlockRu);
    assert.doesNotMatch(unlockRu, /:\d{2}:\d{2}$/, "seconds are not part of an unlock stamp");
    assert.equal(EN.dateTime(unix), unlockEn);
    assert.equal(RU.dateTime(unix), unlockRu);
    assert.equal(strings.localizedUnlockTime(0, "russian"), "");
    assert.equal(strings.localizedUnlockTime(Number.NaN, "english"), "");
});

test("source labels keep brand names untranslated", () => {
    for (const [key, brand] of Object.entries({ gse: "GSE", goldberg: "Goldberg", rune: "RUNE", codex: "CODEX", onlinefix: "OnlineFix" })) {
        assert.equal(EN.sourceLabel(key), brand);
        assert.equal(RU.sourceLabel(key), brand, "brand names stay untranslated");
        assert.match(EN.emulatorBadgeText(key), new RegExp(brand.replace(/[^A-Za-z0-9]/g, ".")));
        assert.notEqual(EN.emulatorBadgeText(key), RU.emulatorBadgeText(key), "the badge wording is localized");
    }
    assert.equal(EN.sourceLabel("steam"), "steam", "an unknown source keeps its raw name");
    assert.equal(EN.sourceLabel(""), "local store");
    assert.equal(RU.sourceLabel(""), "локальное хранилище");
    assert.match(RU.local("GSE"), /GSE/);
    assert.doesNotMatch(RU.local("GSE"), /not Steam/);
});

test("bulk overlay actions cover every shortcut and keep the icons", () => {
    // Every new key must exist in both tables, not only pass the parity check.
    const keys = [
        "bulkOverlayLabel",
        "bulkOverlayDescription",
        "bulkOverlayInstall",
        "bulkOverlayRemove",
        "bulkOverlayConfirmRemove",
        "bulkOverlayNoLibrary",
    ];
    for (const key of keys) {
        assert.ok(Object.prototype.hasOwnProperty.call(EN, key), "EN is missing " + key);
        assert.ok(Object.prototype.hasOwnProperty.call(RU, key), "RU is missing " + key);
        assert.notEqual(EN[key], RU[key], key + " must be translated");
    }
    // Removing must say the downloaded icons survive, or the copy is not honest.
    assert.match(EN.bulkOverlayDescription, /icon/i);
    assert.match(RU.bulkOverlayDescription, /значк/i);

    // The live line: a normal case in both languages.
    assert.equal(EN.bulkOverlayProgress("install", 3, 12), "Installing 3 of 12…");
    assert.equal(EN.bulkOverlayProgress("remove", 3, 12), "Removing 3 of 12…");
    assert.equal(RU.bulkOverlayProgress("install", 3, 12), "Установка: 3 из 12…");
    assert.equal(RU.bulkOverlayProgress("remove", 3, 12), "Удаление: 3 из 12…");
    // 0/0 means the run has not counted yet: no misleading "0 of 0" line.
    assert.equal(EN.bulkOverlayProgress("install", 0, 0), "Installing…");
    assert.equal(RU.bulkOverlayProgress("remove", 0, 0), "Удаление…");
    assert.doesNotMatch(EN.bulkOverlayProgress("install", 0, 0), /0 of 0/);
    assert.doesNotMatch(RU.bulkOverlayProgress("install", 0, 0), /0 из 0/);

    // The summary counts done/skipped/failed and names the first failures.
    assert.equal(
        EN.bulkOverlaySummary("install", 3, 1, 2, ["Game A", "Game B"]),
        "3 installed, 1 skipped, 2 failed (Game A, Game B).",
    );
    assert.equal(EN.bulkOverlaySummary("remove", 2, 0, 0, []), "2 removed, 0 skipped, 0 failed.");
    assert.equal(
        RU.bulkOverlaySummary("install", 3, 1, 2, ["Игра"]),
        "Установлено: 3, пропущено: 1, не удалось: 2 (Игра).",
    );
    assert.equal(RU.bulkOverlaySummary("remove", 0, 0, 0, []), "Удалено: 0, пропущено: 0, не удалось: 0.");
    // A clean run must not leave an empty pair of parentheses behind.
    assert.doesNotMatch(EN.bulkOverlaySummary("install", 3, 0, 0, []), /\(/);
    assert.doesNotMatch(RU.bulkOverlaySummary("remove", 3, 0, 0, []), /\(/);
    // Junk counts are clamped, never printed as NaN.
    assert.equal(EN.bulkOverlaySummary("install", Number.NaN, -1, 0, []), "0 installed, 0 skipped, 0 failed.");
});


