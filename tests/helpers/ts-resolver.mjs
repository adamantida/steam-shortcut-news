/**
 * ESM resolve hook for the Node test suite.
 *
 * The frontend core is written for the Millennium bundle, so it imports
 * extensionless relative modules ("../core/steam") and the two runtime packages
 * that only exist inside Steam. Node's ESM resolver rejects both, which is why
 * the suite could only import modules whose cross-module imports were type-only
 * (issue #18). The hook does two jobs:
 *
 *  1. Extensionless relative specifier from a .ts/.tsx module -> the real file:
 *     <spec>.ts, then <spec>.tsx, then <spec>/index.ts.
 *  2. "@steambrew/client" and "react" -> local stubs, because the real packages
 *     need the Steam client or a React renderer.
 *
 * Registered by tests/helpers/register.mjs, which package.json loads with
 * --import before the test runner starts.
 */
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

const HERE = new URL("./", import.meta.url);

/** Packages that cannot load outside Steam; the tests get local stand-ins. */
const ALIASES = new Map([
    ["@steambrew/client", new URL("./steambrew-stub.mjs", HERE).href],
    ["react", new URL("./react-stub.mjs", HERE).href],
]);

const RELATIVE = /^\.\.?(?:\/|$)/;
const TYPESCRIPT_PARENT = /\.(?:ts|tsx)$/;

function withoutQueryAndHash(href) {
    return href.replace(/[?#].*$/, "");
}

/** existsSync needs a path, not a URL; an unparsable URL simply does not match. */
function isFile(href) {
    try {
        return existsSync(fileURLToPath(href));
    } catch {
        return false;
    }
}

/** <base>.ts, <base>.tsx, <base>/index.ts — first hit wins, null when none exist. */
function findTypeScriptFile(base) {
    const path = withoutQueryAndHash(base.href);
    const candidates = [path + ".ts", path + ".tsx", path.replace(/\/$/, "") + "/index.ts"];
    for (const candidate of candidates) {
        if (isFile(candidate)) {
            return candidate;
        }
    }
    return null;
}

export async function resolve(specifier, context, nextResolve) {
    const aliased = ALIASES.get(specifier);
    if (aliased) {
        return { url: aliased, shortCircuit: true };
    }

    const parent = context.parentURL ? withoutQueryAndHash(context.parentURL) : "";
    if (TYPESCRIPT_PARENT.test(parent) && RELATIVE.test(specifier)) {
        const resolved = findTypeScriptFile(new URL(specifier, context.parentURL));
        if (resolved) {
            // No explicit format: Node must keep its own TypeScript handling
            // (type stripping), which a hard-coded "module" format would skip.
            return { url: resolved, shortCircuit: true };
        }
    }

    return nextResolve(specifier, context);
}
