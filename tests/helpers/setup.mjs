/**
 * Globals the frontend core expects from the Steam client, installed once per
 * test process by tests/helpers/register.mjs, before any test file loads.
 *
 * This module only defines globals; it runs no assertions and no I/O, so it is
 * safe to import from anywhere. Tests may replace or delete a global (for
 * example a test that installs its own localStorage fake and deletes it again).
 */

const LANGUAGE = "en-US";

/** A Map-backed Storage: enough for the config/mapping/emulator-fix helpers. */
function createStorage() {
    const data = new Map();
    return {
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
}

function defineGlobal(name, value) {
    try {
        Object.defineProperty(globalThis, name, {
            value,
            writable: true,
            configurable: true,
            enumerable: true,
        });
    } catch {
        // An existing non-configurable global stays in place; the suite still runs.
    }
}

/**
 * Node 22+ installs a localStorage getter that warns and yields undefined unless
 * --localstorage-file is passed, so probing with typeof would print a warning on
 * every run. A real (or test-installed) Storage is a data property instead.
 */
function hasStorage() {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
    if (!descriptor || !("value" in descriptor)) {
        return false;
    }
    const value = descriptor.value;
    return value !== null && value !== undefined && typeof value.getItem === "function";
}

// navigator.language: deterministic, instead of the machine locale Node reports.
// detectLanguageAsync falls back to it when SteamClient is missing.
function installNavigatorLanguage() {
    try {
        if (globalThis.navigator) {
            Object.defineProperty(globalThis.navigator, "language", {
                value: LANGUAGE,
                writable: true,
                configurable: true,
            });
        } else {
            defineGlobal("navigator", { language: LANGUAGE });
        }
    } catch {
        // A read-only navigator is fine: nothing in the suite requires the language.
    }
}

/**
 * Install (or re-install) every global above. Idempotent, so a test that deletes
 * one of them, typically to prove a module degrades without it, can call this
 * again instead of rebuilding the fakes itself.
 */
export function installTestGlobals() {
    // window: modules probe it for Steam globals and add a storage listener. The
    // tests have no DOM, so globalThis is the honest stand-in; window.localStorage
    // then resolves to the storage below.
    if (typeof globalThis.window === "undefined") {
        defineGlobal("window", globalThis);
    }

    // localStorage: store, config and emulator-fix helpers read and write it.
    if (!hasStorage()) {
        defineGlobal("localStorage", createStorage());
    }

    installNavigatorLanguage();
}

installTestGlobals();
