/**
 * Behaviour tests for the emulator service hint (frontend/core/emulator-fix.ts).
 *
 * Run with: node --test tests/emulator-hint.test.mjs    (Node 24+, type stripping)
 *
 * The hint is what the right-column panel says when the emulator store is empty:
 * a RUNE/CODEX store that declares Count=0 will never record an achievement, so
 * the panel must suggest another crack instead of "wait for the first unlock".
 */
import test from "node:test";
import assert from "node:assert/strict";

import { resetCallables, setCallable } from "./helpers/steambrew-stub.mjs";

const fix = await import("../frontend/core/emulator-fix.ts");

function probe(overrides = {}) {
    return {
        ok: true,
        emulatorType: "rune",
        dllExists: true,
        storeEntries: 0,
        declaredCount: 0,
        ...overrides,
    };
}

test("emulatorHint stays quiet without a usable probe or with real entries", () => {
    assert.equal(fix.emulatorHint(null), "");
    assert.equal(fix.emulatorHint(probe({ ok: false })), "");
    assert.equal(fix.emulatorHint(probe({ storeEntries: 3 })), "");
    assert.equal(fix.emulatorHint(probe({ storeEntries: 3, declaredCount: 0 })), "");
});

test("emulatorHint calls a zero RUNE/CODEX count empty, not managed", () => {
    assert.equal(fix.emulatorHint(probe({ emulatorType: "rune", declaredCount: 0 })), "rune-empty");
    assert.equal(fix.emulatorHint(probe({ emulatorType: "RUNE", declaredCount: 0 })), "rune-empty");
    assert.equal(fix.emulatorHint(probe({ emulatorType: "codex", declaredCount: 0 })), "rune-empty");
});

test("emulatorHint keeps the RUNE-managed line for a real count or no count", () => {
    assert.equal(fix.emulatorHint(probe({ emulatorType: "rune", declaredCount: 3 })), "rune-managed");
    assert.equal(fix.emulatorHint(probe({ emulatorType: "rune", declaredCount: undefined })), "rune-managed");
});

test("emulatorHint names the other empty-store cases", () => {
    assert.equal(fix.emulatorHint(probe({ emulatorType: "", dllExists: false })), "no-emulator");
    assert.equal(fix.emulatorHint(probe({ emulatorType: "gog", dllExists: true })), "no-emulator");
    assert.equal(fix.emulatorHint(probe({ emulatorType: "settings", dllExists: true })), "store-empty");
});

test("probeEmulatorFix normalizes declaredCount", async () => {
    resetCallables();
    setCallable("emulator_probe", () =>
        JSON.stringify({
            ok: true,
            emulatorType: "rune",
            dllExists: true,
            storeEntries: 0,
            declaredCount: 0,
            emulator: "",
            evidence: true,
            suggested: false,
        }),
    );

    const result = await fix.probeEmulatorFix(
        3625660887,
        4348910,
        "D:\\Games\\Probably Stolen v1.0.0.13a\\Probably Stolen.exe",
    );
    assert.ok(result);
    assert.equal(result.declaredCount, 0);
    assert.equal(fix.emulatorHint(result), "rune-empty");
});

test("probeEmulatorFix leaves declaredCount undefined when the backend omits it", async () => {
    resetCallables();
    setCallable("emulator_probe", () =>
        JSON.stringify({
            ok: true,
            emulatorType: "rune",
            dllExists: true,
            storeEntries: 0,
            emulator: "",
            evidence: true,
            suggested: false,
        }),
    );

    const result = await fix.probeEmulatorFix(
        3625660887,
        4348910,
        "D:\\Games\\Probably Stolen v1.0.0.13a\\Probably Stolen.exe",
    );
    assert.ok(result);
    assert.equal(result.declaredCount, undefined);
    assert.equal(fix.emulatorHint(result), "rune-managed");
});
