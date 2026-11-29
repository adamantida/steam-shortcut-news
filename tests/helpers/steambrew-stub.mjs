/**
 * Local stand-in for "@steambrew/client", aliased by tests/helpers/ts-resolver.mjs.
 *
 * backend.ts calls callable() once per backend binding at import time, so this
 * module must be side-effect free. Each returned function delegates to a registry
 * the test fills in with setCallable(); nothing talks to the Steam client.
 *
 * Contract (also documented in docs/DEVELOPMENT.md):
 *   setCallable(name, fn)  register the fake backend answer for one binding
 *   resetCallables()       forget every registration (call between tests)
 *   callable(name)         async function; forwards its single args object to fn
 *
 * An unregistered binding rejects instead of returning undefined, so a test
 * cannot silently pass on a fake zero; the error names the missing binding.
 */

const registry = new Map();

export function setCallable(name, fn) {
    registry.set(String(name), fn);
}

export function resetCallables() {
    registry.clear();
}

export function callable(name) {
    const binding = String(name);
    return async function stubbedCallable(args) {
        const handler = registry.get(binding);
        if (typeof handler !== "function") {
            throw new Error(
                '@steambrew/client stub: no answer for "' + binding + '"; call setCallable("' + binding + '", fn) first',
            );
        }
        return await handler(args);
    };
}

/** The router bridge; only Navigate is used by the core (navigation.ts). */
export const Navigation = {
    Navigate() {},
};

/** Steam's webpack module lookup; the core treats null as "not found" and degrades. */
export function findModule() {
    return null;
}

export const routerHook = {
    addRoute() {},
    removeRoute() {},
};

export const toast = {
    show() {},
};
