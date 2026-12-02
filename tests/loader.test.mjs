/**
 * Proves the test loader works: every module here has runtime cross-module or
 * package imports, so Node's default resolver could not load any of them before
 * tests/helpers/register.mjs existed (issue #18).
 *
 * Run with: pnpm test
 * (that is: node --import ./tests/helpers/register.mjs --test ...)
 */

import test from "node:test";
import assert from "node:assert/strict";

import * as client from "@steambrew/client";
import * as react from "react";

import * as api from "../frontend/core/api.ts";
import * as resolve from "../frontend/core/resolve.ts";
import * as context from "../frontend/core/context.ts";
import * as library from "../frontend/core/library.ts";
import * as emulatorFix from "../frontend/core/emulator-fix.ts";
import * as overlay from "../frontend/core/overlay.ts";
import * as router from "../frontend/core/router.ts";
import * as rss from "../frontend/core/rss.ts";
import * as version from "../frontend/core/version.ts";
import * as versionWatch from "../frontend/core/version-watch.ts";

import { callable, setCallable, resetCallables } from "./helpers/steambrew-stub.mjs";
import * as steambrewStub from "./helpers/steambrew-stub.mjs";
import * as reactStub from "./helpers/react-stub.mjs";

/** Assert a module loaded and still exports functions; behaviour is tested elsewhere. */
function assertFunctions(module, name, exports) {
    for (const exported of exports) {
        assert.equal(typeof module[exported], "function", name + " must export " + exported + "()");
    }
}

test("api.ts loads through the resolver", () => {
    assertFunctions(api, "api", [
        "getContext",
        "clearApiCaches",
        "fetchNews",
        "fetchOwnedGames",
        "fetchSchema",
        "fetchPlayerStats",
        "fetchGlobalPercentages",
        "fetchAppDetails",
        "fetchStoreMedia",
        "fetchEmulatorProgress",
    ]);
});

test("rss.ts, version.ts and version-watch.ts load through the resolver", () => {
    assertFunctions(rss, "rss", ["parsePatchNotes", "parseRfc822", "decodeEntities", "patchNoteToNewsItem"]);
    assertFunctions(version, "version", ["compareBuildIds", "versionState", "formatVersionLabel", "latestBuildOf"]);
    assertFunctions(versionWatch, "version-watch", [
        "readVersion",
        "readVersionList",
        "saveVersion",
        "checkForUpdates",
        "startVersionWatch",
        "stopVersionWatch",
    ]);
});

test("resolve.ts loads through the resolver", () => {
    assertFunctions(resolve, "resolve", [
        "getOwnedGames",
        "invalidateOwnedGames",
        "resolveShortcut",
        "loadAchievementsFor",
    ]);
});

test("context.ts loads through the resolver", () => {
    assertFunctions(context, "context", ["getContext", "clearContextCache"]);
});

test("library.ts loads through the resolver", () => {
    assertFunctions(library, "library", ["isShortcut", "getAppName", "getShortcutExe", "getShortcuts"]);
});

test("emulator-fix.ts loads through the resolver", () => {
    assertFunctions(emulatorFix, "emulator-fix", [
        "probeEmulatorFix",
        "writeEmulatorSchema",
    ]);
});

test("overlay.ts loads through the resolver", () => {
    assertFunctions(overlay, "overlay", ["overlayStatus", "installOverlay", "removeOverlay", "testOverlay"]);
});

test("router.ts loads through the resolver", () => {
    assertFunctions(router, "router", ["browserManager", "currentAppId", "currentPathname", "subscribeToRoute"]);
});

test("the @steambrew/client alias resolves to the stub", () => {
    assert.equal(client.Navigation, steambrewStub.Navigation, "Navigation comes from steambrew-stub.mjs");
    assert.equal(client.findModule, steambrewStub.findModule, "findModule comes from steambrew-stub.mjs");
    assert.equal(client.callable, steambrewStub.callable, "callable comes from steambrew-stub.mjs");
    assert.equal(client.findModule(() => true), null, "no Steam modules in the test process");
});

test("the react alias resolves to the stub, with React 16 era hooks only", () => {
    assert.equal(react.useState, reactStub.useState, "useState comes from react-stub.mjs");
    assert.equal(react.useEffect, reactStub.useEffect, "useEffect comes from react-stub.mjs");
    assert.equal(react.useRef, reactStub.useRef, "useRef comes from react-stub.mjs");

    assert.deepEqual(react.useRef(), { current: undefined });
    const [value, setValue] = react.useState(7);
    assert.equal(value, 7);
    assert.equal(typeof setValue, "function");
    assert.equal(react.useMemo(() => 42), 42);
    const callback = () => {};
    assert.equal(react.useCallback(callback), callback);
    assert.equal(react.useEffect(() => {}), undefined);
});

test("the callable stub delegates to setCallable() and rejects unknown bindings", async () => {
    const seen = [];
    resetCallables();
    setCallable("log_frontend", async (args) => {
        seen.push(args);
        return "logged";
    });

    const logFrontend = callable("log_frontend");
    assert.equal(await logFrontend({ msg: "hello" }), "logged");
    assert.equal(await logFrontend({ msg: "again" }), "logged");
    assert.deepEqual(seen, [{ msg: "hello" }, { msg: "again" }]);

    const missing = callable("api_get");
    resetCallables();
    await assert.rejects(() => missing({ url: "https://example.test" }), /setCallable\("api_get"/);
});
