# Development

## Toolchain

- Node.js 24 or newer. The tests import the TypeScript modules directly and rely on Node's type stripping, which is on by default from Node 23.6 and backported to 22.18; CI uses Node 24.
- pnpm 12
- LuaJIT for the backend tests. CI installs it, it is optional locally.
- The plugin is bundled by `@steambrew/ttc`, the same tool Millennium plugins use.

`package.json` pins `typescript` to 5.9.3 through a pnpm override. TypeScript 7, which the ttc dependency would otherwise install, is not compatible with the Rollup TypeScript plugin that ttc uses, and the build fails with `Cannot read properties of undefined (reading 'ES2015')`. Do not remove the override without testing the build.

## Commands

```
pnpm install            # dependencies
pnpm test               # node --test tests/core.test.mjs
pnpm test:lua           # luajit tests/lua/run.lua
pnpm run dev            # development bundle into .millennium/Dist/index.js
pnpm run build          # production bundle
pnpm run typecheck      # tsc -p frontend --noEmit
```

`pnpm run dev` and `pnpm run build` do not type check, ttc only bundles. Run `pnpm run typecheck` before committing.

CI, in `.github/workflows/build.yml`, runs in this order: `pnpm install --frozen-lockfile`, `pnpm test`, the LuaJIT install, a Lua syntax check over `backend/*.lua`, `pnpm test:lua`, `pnpm run typecheck`, `pnpm run build` and the package step.

## Tests

### Frontend core: `tests/core.test.mjs`

The suite imports the real TypeScript modules; there is no build step and no Steam client:

```js
import * as steam from "../frontend/core/steam.ts";
import * as errors from "../frontend/core/errors.ts";
```

Covered modules are the pure ones: `core/steam.ts`, `core/errors.ts`, `core/store.ts`, `core/achievements-model.ts`, `core/unlocks.ts`, `core/emulator-schema.ts` and `core/dom.ts`. Everything else needs Steam globals or React and is not imported directly.

Rules that keep the suite loadable:

- A tested module must not touch `window`, `localStorage`, `document` or Steam globals at import time. Calls inside functions are fine, because the tests only call the pure parts.
- Cross-module type imports must stay type-only (`import type { ... }`), or a module that is only used for types gets loaded at runtime. Node resolves relative imports by exact path, so a runtime cross-module import would need an explicit `.ts` extension.
- Type stripping erases types but not syntax: no `enum`, no `namespace`, no parameter properties. Keep to erasable TypeScript.
- Modules still being moved between agents load lazily in the test file, so a broken import fails only its own group with the real error instead of collapsing the whole run.

When a helper is added, add it to the matching `frontend/core` module and one test block here. Do not add a test dependency: the suite uses `node:test` and `node:assert/strict` only.

DOM-level behaviour (`findPlaceholder`, marking and restoring the host) needs a document and is not covered yet; only the pure `isPlaceholderCandidate` predicate is. A small fake document is the natural next step if that code starts changing often.

### Backend: `tests/lua/run.lua`

Runs without Millennium:

- byte-compiles every `backend/*.lua`, so a syntax error fails before Steam ever loads the plugin;
- loads `backend/steam.lua` with stub `http`, `json`, `logger`, `fs` and `millennium` modules;
- checks that plain HTTP URLs and hosts outside the whitelist are refused before `http.get` is called, and that a whitelisted endpoint is allowed;
- runs the emulator parser suite, `tests/lua/emulator_formats_test.lua`, which covers `backend/emulator_formats.lua` (BOM/CRLF INI, comments, quoted values, metadata sections, locked rows, the RUNE time-only rule, OnlineFix keys) and the read-only contract of `backend/emulators.lua` (invalid AppIDs, the empty result shape, a stubbed `os.getenv` so the answer never depends on the machine running the suite);
- reads realistic store files from `tests/lua/fixtures/`, so a format change shows up as a failing fixture rather than a silent empty result.

```sh
pnpm test:lua                                  # everything above
luajit tests/lua/emulator_formats_test.lua     # only the emulator parser suite
```

The emulator test file can also be required by the runner (`require("emulator_formats_test").run(report)`), which is how `run.lua` wires it in; the standalone mode is only a shortcut while iterating on a parser.

```sh
# Ubuntu / CI
sudo apt-get install -y luajit

# Windows (one option)
scoop install luajit
```

Without LuaJIT installed, `pnpm test:lua` fails with "command not found"; the Node tests are independent of it.

## Install into Steam

```
install.cmd                    # or: pnpm install && pnpm run build, then install.cmd
install.cmd -SteamPath "D:\Steam"
install.cmd -Force             # copy while Steam is running
```

The script refuses to run while `steam.exe` is open unless `-Force` is passed, builds the plugin, replaces `<Steam>\millennium\plugins\steam-shortcut-news` and reminds you to restart Steam. Restarting is required: Millennium reads plugin bundles at client start, and the reload button in this Millennium build fails with `Function not found: Core_ReloadPlugin`.

## Debugging

Plugin output goes to the Steam console, which is written to `<Steam>\logs\webhelper_js.txt`:

```
grep "shortcut-news" "<Steam>/logs/webhelper_js.txt"
```

Only warnings and errors are logged by default. For the full trace, set the flag in the Steam console and restart the client:

```js
localStorage.setItem("steam-shortcut-news.debug", "1")
```

Lua output is separate. It goes to Millennium's plugin backend log, visible in its settings, not to the text logs.

## Testing without Steam

```sh
node --input-type=module -e "import('./frontend/core/steam.ts').then(m => console.log(m.normalizeName('Kingdom Come: Deliverance II')))"
```

That is the same mechanism `pnpm test` uses, useful for checking one helper while iterating.

## Release

Pushing a tag `v*` runs `.github/workflows/build.yml`, which installs, runs both test suites, type checks, builds, packs `plugin.json`, `backend/` and `.millennium/Dist/`, and attaches the zip to a GitHub release.

## Layout

```
plugin.json              Millennium manifest, the name must match the folder
package.json             scripts and dependencies
backend/                 Lua backend, loaded by Millennium
frontend/core/           logic with no Steam globals where possible
frontend/components/     UI
frontend/index.tsx       plugin entry point
docs/                    architecture, development, roadmap, contracts
tests/core.test.mjs      frontend core behaviour under Node
tests/lua/run.lua        backend syntax, whitelist and emulator checks under LuaJIT
tests/lua/emulator_formats_test.lua  pure emulator parsers and reader contract
tests/lua/fixtures/      realistic INI store files for the parser tests
install.ps1, install.cmd installer
```
