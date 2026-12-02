// Guards the documentation against the code it describes: the exported
// callables, the frontend module map, the test-suite map and the README release
// badge. Every check reads tracked files, so it runs in `pnpm test` with no
// build step and no Steam client.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));

function read(relative) {
    return readFileSync(join(ROOT, relative), "utf8");
}

/** Names in the table `backend/main.lua` returns; a missing entry is unreachable. */
function luaCallables() {
    const source = read("backend/main.lua");
    const start = source.lastIndexOf("return {");
    assert.ok(start >= 0, "backend/main.lua must end with a returned table");
    const block = source.slice(start);
    const end = block.indexOf("\n}");
    assert.ok(end > 0, "the returned table in backend/main.lua must close with a line containing }");
    const names = [...block.slice(0, end).matchAll(/^ {4}([a-z_][a-z0-9_]*)\s*=/gm)].map((match) => match[1]);
    assert.ok(names.length > 0, "the returned table in backend/main.lua must list callables");
    return names;
}

/** The one-name-per-token block under "### Callables" in ARCHITECTURE. */
function architectureCallables() {
    const doc = read("docs/ARCHITECTURE.md");
    const block = doc.match(/### Callables[\s\S]*?```text\n([\s\S]*?)```/);
    assert.ok(block, "docs/ARCHITECTURE.md must keep the callable list in a \`\`\`text fence");
    return block[1].split(/\s+/).filter(Boolean);
}

/** The same block under "## 3. The callable surface" in AGENTS.md. */
function agentsCallables() {
    const agents = read("AGENTS.md");
    const block = agents.match(/## 3\. The callable surface[\s\S]*?```text\n([\s\S]*?)```/);
    assert.ok(block, "AGENTS.md must keep the callable list in a \`\`\`text fence");
    return block[1].split("(")[0].split(/\s+/).filter(Boolean);
}

test("ARCHITECTURE lists exactly the callables backend/main.lua exports", () => {
    const exported = luaCallables();
    const documented = architectureCallables();
    assert.equal(new Set(exported).size, exported.length, "backend/main.lua exports a duplicate callable");
    assert.equal(new Set(documented).size, documented.length, "docs/ARCHITECTURE.md lists a duplicate callable");
    assert.deepEqual(
        [...documented].sort(),
        [...exported].sort(),
        "docs/ARCHITECTURE.md must match the returned table in backend/main.lua; keep the block one name per token",
    );
});

test("AGENTS callable surface matches backend/main.lua", () => {
    const exported = luaCallables();
    const documented = agentsCallables();
    assert.deepEqual(
        [...documented].sort(),
        [...exported].sort(),
        "AGENTS.md section 3 must match the returned table in backend/main.lua",
    );
});

test("every frontend/core module is named in ARCHITECTURE", () => {
    const doc = read("docs/ARCHITECTURE.md");
    const modules = readdirSync(join(ROOT, "frontend", "core")).filter((name) => name.endsWith(".ts"));
    assert.ok(modules.length > 20, "frontend/core should hold more than twenty modules");
    const missing = modules.filter((name) => !doc.includes(name));
    assert.deepEqual(
        missing,
        [],
        "docs/ARCHITECTURE.md must name every frontend/core module; missing: " + missing.join(", "),
    );
});

test("every Node test suite is named in AGENTS and DEVELOPMENT", () => {
    const suites = readdirSync(join(ROOT, "tests")).filter((name) => name.endsWith(".test.mjs"));
    assert.ok(suites.length > 0, "tests/ should hold at least one *.test.mjs suite");
    const agents = read("AGENTS.md");
    const development = read("docs/DEVELOPMENT.md");
    assert.deepEqual(
        suites.filter((name) => !agents.includes(name)),
        [],
        "AGENTS.md must name every tests/*.test.mjs suite",
    );
    assert.deepEqual(
        suites.filter((name) => !development.includes(name)),
        [],
        "docs/DEVELOPMENT.md must name every tests/*.test.mjs suite",
    );
});

test("the README release badge matches package.json", () => {
    const version = JSON.parse(read("package.json")).version;
    const readme = read("README.md");
    const badge = readme.match(/release-(\d+\.\d+\.\d+)/);
    const alt = readme.match(/alt="Release (\d+\.\d+\.\d+)"/);
    assert.ok(badge, "README.md must keep the static shields.io release badge (release-X.Y.Z)");
    assert.ok(alt, 'README.md must keep the badge alt text (alt="Release X.Y.Z")');
    assert.equal(badge[1], version, "README.md badge says " + badge[1] + " but package.json is " + version);
    assert.equal(alt[1], version, "README.md badge alt text says " + alt[1] + " but package.json is " + version);
});
