/**
 * Contract tests for the manual-match decision (frontend/core/manual-match.ts).
 *
 * Run with: node --test tests/manual-match.test.mjs    (Node 24+, type stripping)
 *
 * The page has no renderer in this suite, so the four outcomes of a manual
 * AppID verification are proven here as a plain function: a failed request, an
 * age gate, a non-game app and a confirmed game. Only "confirm" may write a
 * mapping, and its name/image fall back to "" instead of "undefined".
 */
import test from "node:test";
import assert from "node:assert/strict";

import { describeManualCheck } from "../frontend/core/manual-match.ts";

/** A real appdetails answer for a game. */
const PORTAL_2 = {
    appid: 620,
    name: "Portal 2",
    type: "game",
    headerImage: "https://cdn.example/steam/apps/620/header.jpg",
    shortDescription: "Now you're thinking with portals.",
    screenshots: [],
};

/** A failed request never reached a payload. */
function failure(kind = "server", status = 503) {
    return { kind, status, message: "Steam is unavailable" };
}

test("a game confirms the manual match with its name and header image", () => {
    const check = describeManualCheck(620, { data: PORTAL_2, error: null });

    assert.deepEqual(check, {
        kind: "confirm",
        steamAppId: 620,
        name: "Portal 2",
        headerImage: "https://cdn.example/steam/apps/620/header.jpg",
    });
});

test("a missing name or header image falls back to an empty string", () => {
    const nameless = describeManualCheck(620, {
        data: { ...PORTAL_2, name: "" },
        error: null,
    });
    assert.equal(nameless.kind, "confirm");
    assert.equal(nameless.name, "", "an empty name must not become the string undefined");
    assert.equal(
        nameless.headerImage,
        "https://cdn.example/steam/apps/620/header.jpg",
        "a present image survives an empty name",
    );

    const bare = describeManualCheck(620, {
        data: { ...PORTAL_2, name: "", headerImage: "" },
        error: null,
    });
    assert.deepEqual(bare, {
        kind: "confirm",
        steamAppId: 620,
        name: "",
        headerImage: "",
    });
});

test("a non-game app reports its type instead of confirming", () => {
    for (const type of ["dlc", "demo", "software", "video"]) {
        const check = describeManualCheck(900, {
            data: { ...PORTAL_2, type },
            error: null,
        });
        assert.deepEqual(check, { kind: "not-game", steamAppId: 900, type });
    }
});

test("a null payload is a gate, not a failure and not a wrong type", () => {
    // Age gates and region locks answer success:false for a valid AppID.
    const check = describeManualCheck(12345, { data: null, error: null });

    assert.deepEqual(check, { kind: "gated", steamAppId: 12345 });
});

test("a failed request carries the failure and never confirms", () => {
    const error = failure("rate", 429);
    const check = describeManualCheck(12345, { data: null, error });

    assert.deepEqual(check, { kind: "failed", steamAppId: 12345, error });
    assert.equal(check.error, error, "the failure is passed through unchanged for failureText");
});

test("the error branch is decided before the payload branch", () => {
    // ApiResult cannot carry both, but the decision order is part of the
    // contract: a request that failed is never a confirmation, even when a
    // stale payload is attached to the answer.
    const check = describeManualCheck(620, {
        data: PORTAL_2,
        error: failure("network", 0),
    });

    assert.equal(check.kind, "failed");
    assert.equal(check.steamAppId, 620);
});
