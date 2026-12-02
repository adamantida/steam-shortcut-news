/**
 * Store media for one store AppID (#93).
 *
 * Run with: node --import ./tests/helpers/register.mjs --test tests/store-media.test.mjs
 * (Node 24+, type stripping). api.ts builds the request URL and normalises the
 * payload; every backend answer is a setCallable("api_get") fake.
 */
import test from "node:test";
import assert from "node:assert/strict";

import { fetchStoreMedia } from "../frontend/core/api.ts";
import { storePageUrl } from "../frontend/core/steam.ts";
import { resetCallables, setCallable } from "./helpers/steambrew-stub.mjs";

/** The envelope the Lua api_get callable returns; body is the JSON text. */
function okEnvelope(payload) {
    return JSON.stringify({ ok: true, status: 200, body: JSON.stringify(payload), error: "", cached: false });
}

function failEnvelope(error, body, status) {
    return JSON.stringify({
        ok: false,
        status: status === undefined ? 0 : status,
        body: body === undefined ? "" : body,
        error,
    });
}

/** url of the api_get argument, as the stub receives it. */
function requestedUrl(args) {
    return String(args && args.url ? args.url : "");
}

/** One appdetails answer with both media arrays. */
function mediaPayload(data) {
    return { "620": { success: true, data } };
}

/* ------------------------------------------------------------------ */
/* normalisation                                                       */
/* ------------------------------------------------------------------ */

test("fetchStoreMedia normalises screenshots and trailers", async () => {
    resetCallables();
    try {
        setCallable("api_get", async () =>
            okEnvelope(
                mediaPayload({
                    screenshots: [
                        {
                            id: 0,
                            path_thumbnail: "https://cdn.example/ss1_thumb.jpg",
                            path_full: "https://cdn.example/ss1.jpg",
                        },
                        { id: 7, path_thumbnail: "https://cdn.example/ss2_thumb.jpg" },
                        { path_full: "https://cdn.example/ss3.jpg" },
                    ],
                    movies: [
                        {
                            id: 256,
                            name: "Announcement Trailer",
                            thumbnail: "https://cdn.example/m1.jpg",
                        },
                        { id: 257, thumbnail: "https://cdn.example/m2.jpg" },
                    ],
                }),
            ),
        );

        const result = await fetchStoreMedia(620, "english");
        assert.equal(result.error, null);
        assert.deepEqual(result.data, {
            screenshots: [
                {
                    id: 0,
                    thumbnail: "https://cdn.example/ss1_thumb.jpg",
                    full: "https://cdn.example/ss1.jpg",
                },
                { id: 7, thumbnail: "https://cdn.example/ss2_thumb.jpg", full: "" },
                { id: 0, thumbnail: "", full: "https://cdn.example/ss3.jpg" },
            ],
            trailers: [
                { id: 256, name: "Announcement Trailer", thumbnail: "https://cdn.example/m1.jpg" },
                { id: 257, name: "", thumbnail: "https://cdn.example/m2.jpg" },
            ],
        });
    } finally {
        resetCallables();
    }
});

test("rows without a usable field are dropped, never invented", async () => {
    resetCallables();
    try {
        setCallable("api_get", async () =>
            okEnvelope(
                mediaPayload({
                    screenshots: [
                        { id: 1 },
                        { id: 2, path_thumbnail: "", path_full: "" },
                        { id: 3, path_thumbnail: 42, path_full: null },
                        "nonsense",
                        null,
                        {
                            id: "4",
                            path_thumbnail: "https://cdn.example/ok_thumb.jpg",
                            path_full: "https://cdn.example/ok.jpg",
                        },
                    ],
                    movies: [
                        { id: 1, name: "No thumbnail" },
                        { id: 2, name: "Empty", thumbnail: "" },
                        { id: 3, name: "Null", thumbnail: null },
                        "nonsense",
                        null,
                        { thumbnail: "https://cdn.example/trailer.jpg" },
                    ],
                }),
            ),
        );

        const result = await fetchStoreMedia(620, "english");
        assert.equal(result.error, null);
        assert.deepEqual(result.data, {
            screenshots: [
                {
                    id: 0,
                    thumbnail: "https://cdn.example/ok_thumb.jpg",
                    full: "https://cdn.example/ok.jpg",
                },
            ],
            trailers: [{ id: 0, name: "", thumbnail: "https://cdn.example/trailer.jpg" }],
        });
    } finally {
        resetCallables();
    }
});

test("a media answer without arrays is an empty list, not an error", async () => {
    resetCallables();
    try {
        setCallable("api_get", async () => okEnvelope(mediaPayload({ name: "Portal 2" })));
        const result = await fetchStoreMedia(620, "english");
        assert.equal(result.error, null);
        assert.deepEqual(result.data, { screenshots: [], trailers: [] });
    } finally {
        resetCallables();
    }
});

/* ------------------------------------------------------------------ */
/* no media, refusals and failures                                     */
/* ------------------------------------------------------------------ */

test("success:false and a missing entry answer ok(null)", async () => {
    resetCallables();
    try {
        setCallable("api_get", async () => okEnvelope({ "620": { success: false } }));
        const refused = await fetchStoreMedia(620, "english");
        assert.equal(refused.error, null);
        assert.equal(refused.data, null);

        setCallable("api_get", async () => okEnvelope({}));
        const missing = await fetchStoreMedia(621, "english");
        assert.equal(missing.error, null);
        assert.equal(missing.data, null);
    } finally {
        resetCallables();
    }
});

test("a transport error is returned as-is, with no English retry", async () => {
    resetCallables();
    let calls = 0;
    try {
        setCallable("api_get", async () => {
            calls += 1;
            return failEnvelope("forbidden", "Access denied by Steam", 403);
        });

        const result = await fetchStoreMedia(620, "russian");
        assert.ok(result.error, "a 403 is a failure, not an empty answer");
        assert.equal(result.error.status, 403);
        assert.equal(calls, 1, "a transport error is not retried in English");
    } finally {
        resetCallables();
    }
});

/* ------------------------------------------------------------------ */
/* localized fallback and the request URL                              */
/* ------------------------------------------------------------------ */

test("a localized empty answer falls back to English exactly once", async () => {
    resetCallables();
    const urls = [];
    try {
        setCallable("api_get", async (args) => {
            const url = requestedUrl(args);
            urls.push(url);
            if (url.includes("l=russian")) {
                return okEnvelope({ "620": { success: false } });
            }
            return okEnvelope(
                mediaPayload({
                    screenshots: [{ path_thumbnail: "https://cdn.example/ss_thumb.jpg" }],
                    movies: [],
                }),
            );
        });

        const result = await fetchStoreMedia(620, "russian");
        assert.equal(result.error, null);
        assert.equal(result.data.screenshots.length, 1);
        assert.equal(result.data.screenshots[0].thumbnail, "https://cdn.example/ss_thumb.jpg");
        assert.equal(urls.length, 2, "one localized request, one English request");
        assert.match(urls[0], /[?&]l=russian(&|$)/);
        assert.match(urls[1], /[?&]l=english(&|$)/);
    } finally {
        resetCallables();
    }
});

test("an English answer is never requested twice", async () => {
    resetCallables();
    let calls = 0;
    try {
        setCallable("api_get", async () => {
            calls += 1;
            return okEnvelope({ "620": { success: false } });
        });

        // Explicit English: no second request for the same answer.
        const explicit = await fetchStoreMedia(620, "english");
        assert.equal(explicit.error, null);
        assert.equal(explicit.data, null);
        assert.equal(calls, 1);

        // An empty language is English too.
        const empty = await fetchStoreMedia(620, "");
        assert.equal(empty.error, null);
        assert.equal(empty.data, null);
        assert.equal(calls, 2);
    } finally {
        resetCallables();
    }
});

test("a failed English retry keeps the localized no-media answer", async () => {
    resetCallables();
    let calls = 0;
    try {
        setCallable("api_get", async (args) => {
            calls += 1;
            const url = requestedUrl(args);
            if (url.includes("l=russian")) {
                return okEnvelope({ "620": { success: false } });
            }
            return failEnvelope("server_error", "Steam is down", 503);
        });

        // Same contract as fetchAppDetails: the retry only upgrades a valid
        // localized answer; its own failure never turns "no media" into an error.
        const result = await fetchStoreMedia(620, "russian");
        assert.equal(result.error, null);
        assert.equal(result.data, null);
        assert.equal(calls, 2);
    } finally {
        resetCallables();
    }
});

test("the request URL carries the filters and no API key", async () => {
    resetCallables();
    const urls = [];
    try {
        setCallable("api_get", async (args) => {
            urls.push(requestedUrl(args));
            return okEnvelope(mediaPayload({ screenshots: [], movies: [] }));
        });

        const result = await fetchStoreMedia(620, "english");
        assert.equal(result.error, null);
        assert.deepEqual(result.data, { screenshots: [], trailers: [] });
        assert.equal(urls.length, 1);
        assert.equal(
            urls[0],
            "https://store.steampowered.com/api/appdetails?appids=620&l=english&filters=screenshots,movies",
        );
        assert.doesNotMatch(urls[0], /[?&]key=/i);
    } finally {
        resetCallables();
    }
});

test("an invalid AppID is never requested", async () => {
    resetCallables();
    let calls = 0;
    try {
        setCallable("api_get", async () => {
            calls += 1;
            return okEnvelope({});
        });

        for (const appid of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
            const result = await fetchStoreMedia(appid, "english");
            assert.equal(result.error, null);
            assert.equal(result.data, null);
        }
        assert.equal(calls, 0, "no request for an AppID that cannot be a store entry");
    } finally {
        resetCallables();
    }
});

/* ------------------------------------------------------------------ */
/* storePageUrl                                                        */
/* ------------------------------------------------------------------ */

test("storePageUrl answers only for a safe positive integer", () => {
    assert.equal(storePageUrl(620), "https://store.steampowered.com/app/620/");
    assert.equal(storePageUrl(730), "https://store.steampowered.com/app/730/");

    const invalid = [
        0,
        -1,
        -620,
        1.5,
        Number.NaN,
        Number.POSITIVE_INFINITY,
        Number.NEGATIVE_INFINITY,
        Number.MAX_SAFE_INTEGER + 1,
        undefined,
        null,
        "620",
    ];
    for (const appid of invalid) {
        assert.equal(storePageUrl(appid), "", String(appid) + " has no store page");
    }
});