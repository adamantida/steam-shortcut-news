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
pnpm test               # every tests/**/*.test.mjs through tests/helpers/register.mjs
pnpm test:lua           # luajit tests/lua/run.lua
pnpm run dev            # development bundle into .millennium/Dist/index.js
pnpm run build          # production bundle
pnpm run typecheck      # tsc -p frontend --noEmit
```

`pnpm run dev` and `pnpm run build` do not type check, ttc only bundles. Run `pnpm run typecheck` before committing.

CI, in `.github/workflows/build.yml`, runs in this order: `pnpm install --frozen-lockfile`, `pnpm test`, the LuaJIT install, a Lua syntax check over `backend/*.lua`, `pnpm test:lua`, `pnpm run typecheck`, `pnpm run build` and the package step.

## Tests

### Frontend core: `tests/*.test.mjs`

The suite imports the real TypeScript modules; there is no build step and no Steam client:

```js
import * as steam from "../frontend/core/steam.ts";
import * as errors from "../frontend/core/errors.ts";
```

`pnpm test` runs every `tests/**/*.test.mjs` through a small ESM loader, so a module
whose runtime imports are extensionless or point at Steam packages can be imported
too. The current files are `tests/core.test.mjs` (pure helpers), `tests/loader.test.mjs`
(the loader's own smoke test: `core/api.ts`, `resolve.ts`, `context.ts`, `library.ts`,
`emulator-fix.ts` and `router.ts` load and keep their function exports) and
`tests/strings.test.mjs` (EN/RU dictionary parity). Any other `tests/**/*.test.mjs` is
picked up automatically.

#### The loader

`package.json` starts Node with `--import ./tests/helpers/register.mjs`, and Node runs
the same `--import` in every test file process the runner spawns.

- `tests/helpers/register.mjs` imports `setup.mjs`, then calls
  `module.register("./ts-resolver.mjs", import.meta.url)`.
- `tests/helpers/setup.mjs` installs the globals the core expects: `window` is
  `globalThis`, `localStorage` is a Map-backed `Storage` and `navigator.language` is
  `en-US`. It only defines globals, so importing it is safe. It also exports
  `installTestGlobals()`, which re-installs them when a test deletes one.
- `tests/helpers/ts-resolver.mjs` is the resolve hook. From a `.ts`/`.tsx` module, an
  extensionless relative specifier resolves to `<spec>.ts`, then `<spec>.tsx`, then
  `<spec>/index.ts`. `@steambrew/client` and `react` alias to the local stubs below,
  because the real packages need a Steam client or a React renderer.

#### The stubs

`tests/helpers/steambrew-stub.mjs` stands in for `@steambrew/client`. `backend.ts`
calls `callable(name)` once per binding at import time, so the stub returns an async
function that delegates to a registry:

```js
import { setCallable, resetCallables } from "./helpers/steambrew-stub.mjs";

setCallable("api_get", async ({ url }) => JSON.stringify({ ok: true, status: 200, body: "{}" }));
// ... call the code under test ...
resetCallables(); // between tests, so one fake cannot leak into the next
```

An unregistered binding rejects and names the binding; it never returns an empty
value that a test could mistake for a real answer. `Navigation`, `findModule` (always
`null`), `routerHook` and `toast` are no-ops.

`tests/helpers/react-stub.mjs` covers the hooks the modules import (`useEffect`,
`useRef`, `useState`, `useMemo`, `useCallback`). It is for imports only: there is no
renderer, hooks do not run, `useRef()` is `{ current: undefined }` and `useState`
returns `[initial, () => {}]`. Test the pure helpers around a hook, not the hook.

Rules that still keep the suite loadable:

- A tested module must not use a Steam global at import time. `window` and
  `localStorage` exist, but `SteamClient`, `appStore` and the other client globals do
  not, so a lookup inside a function is fine and a top-level call is not.
- Imports may be extensionless from a `.ts`/`.tsx` module; the hook resolves them.
  Nothing resolves an extensionless import from an `.mjs` test file, so write the
  `.ts` extension there (`import * as steam from "../frontend/core/steam.ts"`).
- Type stripping erases types but not syntax: no `enum`, no `namespace`, no parameter
  properties. Keep to erasable TypeScript.
- Modules still being moved between agents load lazily in `core.test.mjs`, so a broken
  import fails only its own group with the real error instead of collapsing the whole
  run.
- Node 26 prints `DEP0205: module.register() is deprecated` once per test process;
  Node 24, which CI uses, does not. The hook still runs: `module.register` is the API
  available since Node 20.6, while `registerHooks` needs synchronous hooks and a newer
  runtime. The warning is noise, not a failure.

#### Adding a test file

Create `tests/<area>.test.mjs`; the glob picks it up with no registration step. Import
`node:test` and `node:assert/strict` only, import the module under test with its
`.ts` extension, and stub every backend call with `setCallable`/`resetCallables`.
Do not add a test dependency.

When a helper is added, add it to the matching `frontend/core` module and one test
block. DOM-level behaviour (`findPlaceholder`, marking and restoring the host) needs
a document and is still covered only by the pure `isPlaceholderCandidate` predicate.
A small fake document is the natural next step if that code starts changing often.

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

## In-game overlay

The overlay is a Rust cdylib in [overlay/](overlay/) plus a dependency-free `dxgi.dll` loader in [overlay/loader/](overlay/). The overlay is loaded either by the experimental GSE build through `steam_settings\load_dlls` or, for RUNE/CODEX/regular Goldberg, by the loader that the panel copies next to the game exe. The loader records its module handle in `DllMain` and does everything else lazily on the first forwarded call: it loads `System32\dxgi.dll` by full path, resolves all 20 exports, then loads the overlay from its own `steam_settings\load_dlls`, falling back to the exe folder's copy (RE Engine copies `dxgi.dll` into `_storage_`). Before touching D3D it checks the host exe name from `overlay.json`. `Present` is then detoured as a function (`retour`, no vtable rewriting) for both swap chain classes, and a D3D12 game's command queue is learned from an `ExecuteCommandLists` detour; the thread-local re-entrancy guard and the `deactivate()` path turn every hook into a pass-through. No DLL injection, no proxy `steam_api64.dll`.

    cd overlay
    cargo test --workspace
    cargo build --workspace --release

The two DLLs must be placed next to the plugin's `overlay/notification.wav` when packaging: `overlay/target/release/shortcut_news_overlay.dll` and `overlay/target/release/dxgi.dll`. For a local test, copy them to `overlay/`, then use the achievements panel's install action. `overlay.log` next to the overlay DLL records hook, D2D and watcher errors; `overlay-loader.log` next to it records the proxy load (`start system=`, `resolved=20/20`, `overlay loaded`).

### Achievement art in the toast

The emulator schema rarely carries icons, so the panel supplies them. When it has the Steam schema (API key) and the overlay is installed, it calls `overlay_icons`, which writes `steam_settings\load_dlls\icons.json` with the Steam CDN URLs (https only, Steam hosts only, up to 500 entries). At startup the overlay downloads the missing images through WinINet into `icons\<apiname>.<ext>`: it checks the PNG/JPEG/GIF/WebP signature, caps a file at 1 MB, uses 8 s timeouts, and only talks to the Steam CDN hosts. `state::icon_for` tries the schema first and then the cache; `sample_icon` (Test toast) falls back to the first cached file. The watcher re-checks the manifest every ~5 s while the game runs and re-runs the download when it changes, so a panel sync during play is picked up without a restart; a toast without an icon also kicks a refresh for the next one. `overlay.log` records `icons: manifest=N cached=N downloaded=N failed=N`. Without an API key, or offline, the toast keeps the gray placeholder — nothing crashes.

The toast itself is 340×108 and every text block is a DirectWrite layout with `DWRITE_WORD_WRAPPING_WRAP` and character trimming plus an ellipsis sign, drawn inside an axis-aligned clip: the title gets one line, the description two and the game name one, so a long Russian name can never draw outside the card.

### Which loader is used

The overlay is a separate DLL. Emulators with Goldberg's `load_dlls` hook (the experimental build) load it from `steam_settings\load_dlls`: in the official Latest Build archive, the root `steam_api64.dll` has no `load_dlls` string, while `experimental/steam_api64.dll` does. RUNE does not replace `steam_api64.dll` at all — it keeps the genuine Valve DLL (1065 exports, no `load_dlls`) and substitutes `Steam\steamclient64.dll` — so it has no hook to piggyback on. For those games the panel installs `dxgi.dll` next to the exe; Windows loads it before the renderer starts, it forwards every system dxgi export and loads the overlay itself. The plugin never replaces `steam_api64.dll` or an emulator's DLL.

The steps below are only needed when you prefer the official experimental build over the built-in proxy:

1. Open the [official Goldberg page](https://mr_goldberg.gitlab.io/goldberg_emulator/) and download **Latest Build**.
2. From the archive, take `experimental/steam_api64.dll` for a 64-bit game (`experimental/steam_api.dll` for a 32-bit one), not the root `steam_api64.dll`.
3. Keep a backup of the game's current DLL, replace it with the experimental one next to the game executable, and restart the game.
4. Open the shortcut page again (or press **Check again** in the overlay section); `overlay_status` reads the new DLL and reports `gseExperimental: true`.
5. The experimental build also blocks non-LAN connections. If the game needs them, follow its `experimental/Readme.txt` and create `disable_lan_only.txt` beside the DLL (or set the equivalent option in the fork's `configs.main.ini`).

The in-process renderer draws D3D11 and D3D12 games. A Vulkan title still keeps the Steam-client toast: the implicit layer that draws there is the 0.9.0 task.

### DX12 games draw through the game's own queue

DD2 loads `D3D12\D3D12Core.dll` and `amd_fidelityfx_*_dx12.dll` and renders through DX12, while its exe still imports `d3d11.dll`, so the renderer cannot be detected from imports. Two things made an earlier attempt crash DD2: rewriting the swap chain vtable (REFramework's `dinput8.dll` hooks the same vtable and the game treats a rewritten one as tampering) and creating a second `ID3D12Device`/queue pair. The current path keeps both out of the game's way:

- `Present` and `Present1` are function detours installed from throwaway swap chains, one per swap chain class, before the game creates its own.
- `ID3D12CommandQueue::ExecuteCommandLists` is detoured on a throwaway queue (the vtable is shared); the first direct queue whose device owns the back buffer is remembered.
- `dx12.rs` paints the toast bitmap with Direct2D into a WIC bitmap, uploads it into a texture and submits **one** command list to that queue per frame — upload, barrier the back buffer to `RENDER_TARGET`, draw, barrier back to `PRESENT`. The frame is skipped while the previous one is still executing, so the present thread never blocks.
- `IASetPrimitiveTopology` has to be called on the command list: the pipeline state only names the topology *type*, and without it the draw silently rasterises nothing while clears still work.
- A proxy swap chain that answers only the base interface (DD2) is driven through raw vtable calls; the current back buffer comes from `IDXGISwapChain3::GetCurrentBackBufferIndex` when available and from `last present count % buffer count` otherwise.
- Applying graphics settings may replace the device while the swap chain wrapper survives, so every frame checks that the back buffer still belongs to the backend's device; a failed rebuild is retried after 10 s instead of disabling the renderer.

Logs to expect from a DX12 title: `flip swapchain ready, Present and queue detoured`, `present hooks installed`, `dx12: backend ready`, and `overlay-state.json` with `{"renderer":"dx12"}`. A Vulkan title logs `present: unknown swapchain device, overlay disabled` once.

### Switching emulators: saves and achievements

Replacing a RUNE/CODEX `steam_api64.dll` with the experimental Goldberg one moves the game to a different save and achievement store:

| Emulator | Saves and achievements |
|---|---|
| RUNE / CODEX | `%PUBLIC%\Documents\Steam\<RUNE or CODEX>\<appid>\remote\...` and `achievements.ini` |
| GSE / gbe_fork | `%APPDATA%\GSE Saves\<appid>\remote\...` and `achievements.json` |
| Official Goldberg | `%APPDATA%\Goldberg SteamEmu Saves\<appid>\remote\...` and `achievements.json` |

The panel's `overlay_status` returns both `saves` and `achievements` summaries. **Copy saves** copies the `remote` tree into the Goldberg store, and **Migrate achievements** merges the unlocked entries into `Goldberg SteamEmu Saves\<appid>\achievements.json`; both back up an existing target file first and never change the source. DD2 uses numeric achievement API names (`"1"`, `"2"`, ...), so the RUNE INI section keys map directly onto Goldberg's JSON keys — no schema order guess is needed.

`gbe_fork` (Detanup01) is a maintained fork whose experimental build does implement `load_dlls`, but it keeps saves in `%APPDATA%\GSE Saves`. The overlay works with it; only the save store differs, and the panel reads both stores.

For DD2 specifically, copying the RUNE `remote` files into the Goldberg store did not make the game accept them: it showed the first-launch language setup and regenerated `data00-1.bin`, because the profile is tied to the emulator (and account) that wrote it. RUNE runs with `#AccountId=0` in `Steam\steam_emu.ini`, i.e. the anonymous SteamID64 `76561197960287930`; a GSE setup only sees those saves when its `account_steamid` matches. Restoring the original `steam_api64.dll` from `steam_api64.dll.o` (the RUNE crack's backup of the working API) brought the saves and the "Load last save" menu back; the migration buttons are only offered when Goldberg is the emulator that runs the game.

### Launching the game for an overlay test

`steam.exe -applaunch <shortcut appid>` can resolve a non-Steam shortcut to a different AppID and fail with `AppError_9` ("the game's configuration is unavailable"). Launch the desktop shortcut instead: `steam://rungameid/<shortcut id>`, where the id is the 64-bit form of the shortcut AppID (`appid << 32`). County of Fortune, for example, is `steam://rungameid/13838005983428739072` for shortcut AppID `3221911840`. Starting the game's exe directly also loads the overlay, but it skips Steam's launch path.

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
For a module with runtime imports, add the loader the same way:

```sh
node --import ./tests/helpers/register.mjs --input-type=module -e "import('./frontend/core/resolve.ts').then(m => console.log(typeof m.resolveShortcut))"
```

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
tests/loader.test.mjs    loader smoke test: six modules with runtime imports
tests/helpers/           loader: register, resolver, setup and the package stubs
tests/lua/run.lua        backend syntax, whitelist and emulator checks under LuaJIT
tests/lua/emulator_formats_test.lua  pure emulator parsers and reader contract
tests/lua/fixtures/      realistic INI store files for the parser tests
install.ps1, install.cmd installer
```
