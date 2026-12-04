# Development

## Quick start

Requirements: Windows for the overlay, Node.js 24+ (CI uses 24), pnpm 12, Lua
5.1 or LuaJIT, and a stable Rust toolchain with the MSVC target. The frontend
tests need no Steam client.

```bash
pnpm install --frozen-lockfile
pnpm test               # every tests/**/*.test.mjs
pnpm test:lua           # luajit tests/lua/run.lua
pnpm run typecheck
pnpm run build          # .millennium/Dist/index.js

cargo test  --workspace --manifest-path overlay/Cargo.toml --release
cargo build --workspace --manifest-path overlay/Cargo.toml --release
cp overlay/target/release/{shortcut_news_overlay,dxgi}.dll overlay/
```

`pnpm run build` and `pnpm run dev` do **not** type check — ttc only bundles.
Run `pnpm run typecheck` before committing.

### Toolchain notes

- `package.json` pins `typescript` to 5.9.3 through a pnpm override. TypeScript 7,
  which the ttc dependency would otherwise install, is incompatible with the
  Rollup TypeScript plugin ttc uses and fails with
  `Cannot read properties of undefined (reading 'ES2015')`. Do not remove the
  override without testing the build.
- `pnpm test:lua` needs LuaJIT. Without it, `lua tests/lua/run.lua` runs the same
  checks under Lua 5.1. Install LuaJIT with `sudo apt-get install -y luajit`
  (Ubuntu/CI) or `scoop install luajit` (Windows).
- Node 26 prints `DEP0205: module.register() is deprecated` once per test process;
  Node 24, which CI uses, does not. The hook still runs — it is noise, not a
  failure.
- The overlay only builds on Windows. `cargo test --workspace` compiles the
  `cdylib` and the demo binaries.

## Tests

### Frontend core

The suite imports the real TypeScript modules; there is no build step:

```js
import * as steam from "../frontend/core/steam.ts";
import * as errors from "../frontend/core/errors.ts";
```

`pnpm test` runs every `tests/**/*.test.mjs` through a small ESM loader, so a
module whose runtime imports are extensionless or point at Steam packages can be
imported too. Current files:

| File | Covers |
|---|---|
| `tests/core.test.mjs` | Pure helpers, matching, achievements merge, placement predicate, storage (`saveConfig` refusal), `requestRaw`, context backoff, ownership visibility, in-flight achievement dedupe, callable timeouts, version-pass bounds, tri-state `unlocked` |
| `tests/dom.test.mjs` | The placement helpers on a fake document: dashed-box detection, largest-box choice, marking/restore, the shared style element, cached scans and the right-column anchor (class and text fallback) |
| `tests/seen-news.test.mjs` | The unread marker: sanitising, prefix vs date comparison, marking, the 500-entry cap and a refusing storage |
| `tests/manual-match.test.mjs` | The manual AppID decision: confirm, not-game, gated, failed and the empty-name fallback |
| `tests/home-shelf.test.mjs` | The home shelf: route gate, one entry per shortcut, newest-first order and the geometry-based column anchor |
| `tests/achievement-list.test.mjs` | The achievement list model: rarity threshold, earned/locked split, filters, concealed-text search and the four sort orders |
| `tests/achievement-panel.test.mjs` | The compact panel model: the featured unlock, the 8/6 row limits, overflow and the list-only mode |
| `tests/emulator-hint.test.mjs` | The service hint: RUNE/CODEX `Count=0` means "never recorded", not "wait for the first unlock"; `declaredCount` normalization |
| `tests/unlock-sound.test.mjs` | The client toast vs overlay sound, and the icon manifest's `displayName`/`description` fallback |
| `tests/local-schema.test.mjs` | The local schema fallback: icon-hash mapping, the backend answer, no-key lists and emulator progress next to them |
| `tests/ui-guards.test.mjs` | The pure click/async guards: a same-row click keeps the news owner, a late answer is dropped after navigation, and `achievementsLoadKey` ignores display-only settings while every field the load reads changes it |
| `tests/strings.test.mjs` | EN/RU parity, every formatter's `SAMPLES`, failure text, the key-storage notice and the refused-save notice |
| `tests/sound.test.mjs` | WAV validation (`looksLikeWav`, size, read errors) and the sound callable answers |
| `tests/rss.test.mjs` | The SteamDB feed parser: entities, RFC-822 dates, `build#<id>`, broken/empty XML, limit |
| `tests/loader.test.mjs` | The loader itself: every module with runtime imports resolves and keeps its exports |
| `tests/docs.test.mjs` | Doc guards: the callable surface against `backend/main.lua`, the `frontend/core` map, the test-suite map, the README release badge, the installer's Node/lockfile policy and the shipped sound presets |

#### The loader and its stubs

`package.json` starts Node with `--import ./tests/helpers/register.mjs`, and Node
runs the same `--import` in every test file process the runner spawns.

- `register.mjs` imports `setup.mjs`, then calls
  `module.register("./ts-resolver.mjs", import.meta.url)`.
- `setup.mjs` installs the globals the core expects: `window` is `globalThis`,
  `localStorage` is a Map-backed `Storage`, and `navigator.language` is `en-US`.
  It also exports `installTestGlobals()`, which re-installs them after a test
  deletes one.
- `ts-resolver.mjs` resolves an extensionless relative specifier from a
  `.ts`/`.tsx` module to `<spec>.ts`, then `<spec>.tsx`, then
  `<spec>/index.ts`. `@steambrew/client` and `react` alias to the local stubs.
- `steambrew-stub.mjs` stands in for `@steambrew/client`. `backend.ts` calls
  `callable(name)` at import time, so the stub returns an async function that
  delegates to a registry:

```js
import { setCallable, resetCallables } from "./helpers/steambrew-stub.mjs";

setCallable("api_get", async ({ url }) => JSON.stringify({ ok: true, status: 200, body: "{}" }));
// ... call the code under test ...
resetCallables(); // between tests, so one fake cannot leak into the next
```

An unregistered binding rejects and names the binding; it never returns an empty
value a test could mistake for a real answer. `Navigation`, `findModule` (always
`null`), `routerHook` and `toast` are no-ops. `react-stub.mjs` covers the hooks
the modules import, but there is no renderer: hooks do not run, `useRef()` is
`{ current: undefined }` and `useState` returns `[initial, () => {}]`. Test the
pure helpers around a hook, not the hook.

Rules that keep the suite loadable:

- A tested module must not use a Steam global at import time. `window` and
  `localStorage` exist; `SteamClient`, `appStore` and the other client globals
  do not. A lookup inside a function is fine, a top-level call is not.
- Imports may be extensionless from a `.ts`/`.tsx` module. Nothing resolves an
  extensionless import from an `.mjs` test file, so write the `.ts` extension
  there.
- Type stripping erases types but not syntax: no `enum`, no `namespace`, no
  parameter properties.

#### Adding a test

Create `tests/<area>.test.mjs`; the glob picks it up with no registration step.
Import `node:test` and `node:assert/strict` only, import the module under test
with its `.ts` extension, and stub every backend call with
`setCallable`/`resetCallables`. Do not add a test dependency.

DOM-level behaviour (`findPlaceholder`, marking and restoring the host) still
needs a document and is covered only by the pure `isPlaceholderCandidate`
predicate. A small fake document is the natural next step if that code starts
changing often.

### Lua backend

`tests/lua/run.lua` runs without Millennium:

- byte-compiles every `backend/*.lua`, so a syntax error fails before Steam loads
  the plugin;
- loads `backend/steam.lua` with stub `http`, `json`, `logger`, `fs` and
  `millennium` modules;
- checks that plain HTTP URLs and hosts outside the whitelist are refused before
  `http.get` is called, and that a whitelisted endpoint is allowed;
- runs `tests/lua/backend_test.lua` (negative and per-key HTTP cache, eviction,
  the bulk `keepIcons` removal,
  store file times, account context, probe, `test_emulator_dll_ownership`, `io`
  fallback, a byte-exact overlay DLL copy, a failed handle write and a failed
  flush, a short read, a version-only folder under the no-`fs.list_recursive`
  fallback, a failed JSON replace that keeps the previous file, the callable
  wrappers (a quiet and a hostile world, `cache_clear` answering 0), the
  schema-then-`steam_appid.txt` order, the GSE `configs.overlay.ini` edit gating,
  the atomic achievement-store write, the 20 s store cache, `steam_api64.dll`
  read once per status call and case-insensitive INI sections) and
  `tests/lua/emulator_formats_test.lua` (BOM/CRLF INI, comments, quoted values,
  metadata sections, locked rows, the RUNE time-only rule, OnlineFix keys,
  invalid AppIDs, the empty-result shape, a stubbed `os.getenv`);
- reads realistic store files from `tests/lua/fixtures/`, so a format change
  shows up as a failing fixture rather than a silent empty result.

```bash
pnpm test:lua                                # everything above
luajit tests/lua/emulator_formats_test.lua   # only the parser suite
lua tests/lua/run.lua                        # same checks under Lua 5.1
```

The emulator test file can also be required by the runner
(`require("emulator_formats_test").run(report)`); standalone mode is only a
shortcut while iterating on a parser.

### Rust

Unit tests sit next to the code: state parsing, watch IDs, icon file names and
path containment, the host-exe gate, the D3D12 queue policy, the queue capture
bound and dedupe, the D3D12 bitmap format, the vtable slots the hook expects,
the publish-before-enable order (and the cleared slot after a failed enable),
the ThreadFreeze walk (one advance per thread, caller and other processes
skipped), the D2D device-loss decision, the two flip backends (and that only
D3D12 detours the queue), the `start_once` claim and the seven-slot
`DXGID3D10*` shims.

```bash
cargo test --workspace --manifest-path overlay/Cargo.toml --release
```

## Build and install

```bash
pnpm run dev     # development bundle
pnpm run build   # production bundle into .millennium/Dist/index.js
```

The installer runs `pnpm install --frozen-lockfile`, builds, stages and swaps
the plugin folder:

```bash
install.cmd
install.cmd -SteamPath "D:\Steam"
install.cmd -Force                # copy while Steam is running
install.cmd -DryRun               # print every path and action, change nothing
install.cmd -Uninstall            # remove the plugin folder, keep %APPDATA%\shcut-news
install.cmd -Uninstall -PurgeData # ... and delete %APPDATA%\shcut-news
install.cmd -Uninstall -DryRun    # print the removal plan, change nothing
```

It refuses to run while `steam.exe` is open unless `-Force` is passed; `-DryRun`
works with Steam open because it changes nothing, and it does not build the
plugin, so it needs no build output.

`-Uninstall` removes only `<Steam>\millennium\plugins\steam-shortcut-news` and
keeps `%APPDATA%\shcut-news` (the sound library, achievement copies, saved
versions and installer backups), printing where it is. `-PurgeData` — only
valid with `-Uninstall` — deletes that folder too. It never touches a game
folder: the per-game overlay files are removed from the panel, one game at a
time.

Nothing the installer creates for its own bookkeeping lives in Millennium's
plugin scan path (`<Steam>\millennium\plugins`), because Millennium loads every
folder there and a second `steam-shortcut-news*` folder makes Steam fail to
start:

| Working copy | Path |
| --- | --- |
| staging | `%TEMP%\shcut-news-install-<pid>` |
| swap | `<Steam>\millennium\.scn-swap` |
| rollback | `<Steam>\millennium\.scn-old` |
| backup | `%APPDATA%\shcut-news\backup\<version>` |

The build is staged in `%TEMP%`, then copied into `.scn-swap` on the plugin
folder's volume; a move across volumes would be a copy and a delete, so the
verified staged copy is placed there first. The swap itself is two same-volume
renames: the previous install is renamed to `.scn-old` (after a copy of it is
kept under the backup path, named from the installed `plugin.json` version) and
the swap copy is renamed into `plugins\steam-shortcut-news`. On failure the
previous install is restored from `.scn-old`, or from the backup when the
rollback copy is gone; the rollback and backup copies are deleted only after the
new install passes the checks, and the staged copy in `%TEMP%` is removed
either way. A run interrupted between the two renames is put back in order by
the next run: a live folder missing from `plugins` is restored from
`.scn-old`, and a stale `.scn-swap` or `.scn-old` is removed.

The installer refuses to start when `plugins` already holds more than one
`steam-shortcut-news*` folder, or a single one under a different name, and
prints every path it found.

Restarting Steam is required: Millennium reads plugin bundles at client start,
and the reload button in this Millennium build fails with
`Function not found: Core_ReloadPlugin`.

The installer copies `overlay\shortcut_news_overlay.dll`, `overlay\dxgi.dll`
and every `overlay\sounds\*.wav` preset when they exist; build the DLLs first and
copy them into `overlay\` (see above). A missing `dxgi.dll` only means
RUNE/CODEX games will not get the in-game overlay, and a missing
`overlay\sounds` folder still installs the overlay; the toast is silent until a
preset is added.

## In-game overlay

The overlay is a Rust `cdylib` in `overlay/` plus a dependency-free `dxgi.dll`
loader in `overlay/loader/`. The loader records its module handle in `DllMain`
and does everything else lazily on the first forwarded call: it loads
`System32\dxgi.dll` by full path, resolves all 20 exports, then loads the overlay
from its own `steam_settings\load_dlls`, falling back to the exe folder's copy
(RE Engine copies `dxgi.dll` into `_storage_`), and calls the overlay's
`overlay_start` export. The overlay's `DllMain` only records `INSTANCE`, calls
`DisableThreadLibraryCalls` and spawns an init thread whose first statement is a
`LoadLibraryW(kernel32)` + `FreeLibrary` gate that parks until `DllMain`
returns. Both paths meet in `start_once`, where a non-blocking claim decides the
winner and the loser returns; `overlay.log` says `init: via loader export` or
`init: via DllMain thread`. The two `DXGID3D10*` exports are forwarded with all
seven slots (the target arity is undocumented). Before touching D3D the overlay checks the host exe name from
`overlay.json`.

`Present` is detoured as a function (`retour`), not by rewriting a vtable, for
both swap chain classes. A D3D12 game's command queue is learned from an
`ExecuteCommandLists` detour. The thread-local re-entrancy guard and the
`deactivate()` path turn every hook into a pass-through. No DLL injection, no
proxy `steam_api64.dll`.

Two rules keep a hook safe while it goes live. First, the trampoline is
published before the detour is enabled: `retour` builds it inside
`RawDetour::new`, and `publish_original`/`publish_slot` store it before
`enable()` patches the prologue. The frozen threads are resumed only after both
steps, and a failed enable clears the trampoline (and the slot's target) again,
so a retry starts from the same state. Without that order a `Present` in the
window would answer `E_FAIL`, and an `ExecuteCommandLists` would drop its
command lists instead of forwarding them.

Second, `ThreadFreeze` reads the whole toolhelp snapshot before suspending
anything and advances it exactly once per thread — the 0.9.6 loop `continue`d
after a successful `SuspendThread`, which skipped the advance and re-suspended
the same thread until the 127-count limit. It reserves its handle list (and the
filtered target list) before the first `SuspendThread`, so nothing allocates
while the other threads are frozen and a suspended thread cannot deadlock the
allocator.

`install_flip` tries a D3D12 dummy first — device, queue and flip chain, with
`ExecuteCommandLists` detoured on the dummy queue's shared vtable — then a D3D11
`FLIP_DISCARD` dummy for the same `Present` class when `D3D12CreateDevice` fails
(a pre-DX12 GPU, a VM). The Present hooks are installed by either backend; only
the D3D12 one detours the queue, and a failed queue detour only logs, because
aborting the flip hook there used to leave a modern D3D11 game with no overlay
while `hook::active()` still answered true. `SHORTCUT_NEWS_NO_D3D12=1` forces the
D3D11 path for testing on a D3D12 machine.

### Build and verify

```bash
cd overlay
cargo test --workspace
cargo build --workspace --release
```

The two DLLs and the `overlay/sounds/` presets must be in `overlay/` when
packaging: `overlay/target/release/shortcut_news_overlay.dll` and
`overlay/target/release/dxgi.dll`. For a local test, copy them into `overlay/\`
and use the achievements panel's install action.

Fast checks without a game:

```bash
overlay/target/release/dx12_demo.exe <folder>   # flip-model D3D12 frame + toast
overlay/target/release/overlay_demo.exe         # D3D11 toast
```

Logs: `overlay.log` and `overlay-loader.log` next to the overlay DLL. Expect
`start system=`, `resolved=18/18` (plus `missing=<names>` when the system DLL
lacks exports), `overlay loaded` from the loader, and
`flip swapchain ready`, `present hooks installed`, `dx12: backend ready` from a
DX12 game.

### Which loader is used

Emulators with Goldberg's `load_dlls` hook (the experimental build) load the
overlay from `steam_settings\load_dlls`: in the official Latest Build archive the
root `steam_api64.dll` has no `load_dlls` string, while
`experimental/steam_api64.dll` does. RUNE does not replace `steam_api64.dll` at
all — it keeps the genuine Valve DLL (1065 exports, no `load_dlls`) and
substitutes `Steam\steamclient64.dll` — so it has no hook to piggyback on. For
those games the panel installs `dxgi.dll` next to the exe; Windows loads it
before the renderer starts, it forwards every system dxgi export and loads the
overlay itself. The plugin never replaces `steam_api64.dll` or an emulator's DLL.

The steps below are only needed when you prefer the official experimental build
over the built-in proxy:

1. Download **Latest Build** from the [official Goldberg page](https://mr_goldberg.gitlab.io/goldberg_emulator/).
2. Take `experimental/steam_api64.dll` for a 64-bit game
   (`experimental/steam_api.dll` for a 32-bit one), not the root
   `steam_api64.dll`.
3. Back up the game's current DLL, replace it with the experimental one next to
   the executable, and restart the game.
4. Reopen the shortcut page or press **Check again**; `overlay_status` reads the
   new DLL and reports `gseExperimental: true`.
5. The experimental build also blocks non-LAN connections. If the game needs
   them, follow its `experimental/Readme.txt` and create `disable_lan_only.txt`
   beside the DLL (or set the equivalent option in `configs.main.ini`).

### DX12 games draw through the game's own queue

DD2 loads `D3D12\D3D12Core.dll` and `amd_fidelityfx_*_dx12.dll` and renders
through DX12, while its exe still imports `d3d11.dll`, so the renderer cannot be
detected from imports. Two things made an earlier attempt crash DD2: rewriting
the swap chain vtable (REFramework's `dinput8.dll` hooks the same vtable and the
game treats a rewritten one as tampering) and creating a second
`ID3D12Device`/queue pair. The current path keeps both out of the game's way:

- `Present` and `Present1` are function detours installed from throwaway swap
  chains, one per swap chain class, before the game creates its own.
- The renderer borrows the device from the presented back buffer (`GetDevice`)
  and never calls `D3D12CreateDevice`; every resource and the queue must belong
  to that device.
- `ID3D12CommandQueue::ExecuteCommandLists` is detoured on a throwaway queue (the
  vtable is shared). Captured queues are owned COM references — at most eight,
  deduplicated — released when the device changes (detected from the back
  buffer) or a draw fails, and a table with no acceptable queue is cleared
  before the next attempt. The selection policy is: the direct queue whose
  `GetDevice` matches the back buffer's device first, an unverified direct queue
  second (a proxy queue refuses the query), and never a queue known to belong to
  another device. An unverified pick logs
  `dx12: queue identity unverified, drawing on a captured direct queue` once.
- `dx12.rs` paints the toast bitmap with Direct2D into a WIC bitmap, uploads it
  into a texture and submits **one** command list to that queue per frame —
  upload, barrier the back buffer to `RENDER_TARGET`, draw, barrier back to
  `PRESENT`. The frame is skipped while the previous one is still executing, so
  the present thread never blocks.
- `IASetPrimitiveTopology` has to be called on the command list: the pipeline
  state only names the topology *type*, and without it the draw silently
  rasterises nothing while clears still work.
- A proxy swap chain that answers only the base interface (DD2) is driven through
  raw vtable calls; the current back buffer comes from
  `IDXGISwapChain3::GetCurrentBackBufferIndex` when available and from
  `last present count % buffer count` otherwise.
- Applying graphics settings may replace the device while the swap chain wrapper
  survives, so every frame checks that the back buffer still belongs to the
  backend's device. A build that finds no captured queue for the new device
  empties the table and retries in 250 ms; any other rebuild failure or a failed
  draw is retried after 10 s instead of disabling the renderer.

A Vulkan title logs `present: unknown swapchain device, overlay disabled` once.
The implicit Vulkan layer is the 0.10.0 task.

### D3D11 device loss

The D3D11 renderer keeps its `ID3D11Device`, the immediate device context and
the D2D device context between frames. A game that resets or recreates its
device — an alt-tab device reset, a second swap chain on another device —
leaves the cached D2D context on the old device: the render target view and the
D2D bitmap belong to it, so every later frame fails. Every frame compares the
presented device with the cached one and drops the renderer when they differ,
and `draw_d3d11` also drops it when `CreateRenderTargetView` or `EndDraw`
answers `D2DERR_RECREATE_TARGET`, `DXGI_ERROR_DEVICE_REMOVED` or
`DXGI_ERROR_DEVICE_RESET`. The next Present rebuilds the renderer on the
current device; any other error is logged and the renderer is kept, so a
transient failure cannot thrash the D2D device.

### Toast layout

The toast is 340×108. Every text block is a DirectWrite layout with
`DWRITE_WORD_WRAPPING_WRAP` and character trimming plus an ellipsis sign, drawn
inside an axis-aligned clip: title one line, description two, game name one. Never
draw toast text with `NO_WRAP` — a long Russian name would leave the card.

### Toast animation

The toast animates for the whole 6 s it is on screen. The card slides in from the
right (34 px) while scaling 0.96 → 1.0 with a small overshoot over 420 ms; the
icon pops 0.86 → 1.0 inside it. The exit takes 240 ms: fade plus a 10 px drift.
When a second toast arrives the stack reflows smoothly instead of jumping.

Rare achievements (global unlock rate ≤ 10 %) get gold rays behind the icon: ten
thin rays and a counter-rotating gold ring that keep turning slowly for the whole
toast, with the ring pulsing every 1.8 s. Rarity comes from `icons.json` (the
panel writes `percent` per achievement); a manifest without the field simply
never marks a toast rare. Everything is drawn inside the card clip, so the effect
cannot escape the card. The demo's test toast is created rare on purpose, so the
rays are visible without a game.

### First unlock

GSE (and the RUNE/CODEX family) creates `achievements.json` with the first
unlock, so the first successful read already contains it. Both watchers
therefore treat that read as history only for entries that are already old: an
entry whose `earned_time` is inside the freshness window (10 min overlay,
15 min client) stays fresh and goes through the normal diff, and a store that
did not exist at watch start marks all its entries (including `time=0`) as
news. Without this rule the first unlock became the baseline and only the
second one toasted.

The first toast can also beat the schema/icon cache. The toast stores the
achievement API name (`icon_name`) and `state::active_toasts` retries
`icon_for` on every frame while the icon is missing, so the first toast gains
its art as soon as the cache is ready; the test toast and later unlocks keep
their icon. Logs: `watch: toast <name> icon=<path|none>`.

The cache lookup is `cached_icon(name)`, which takes the **module directory**
and calls `cached_icon_in`, which appends `icons` once. Passing `cache_dir()`
into the helper (the 0.9.28 refactor did) looks in `icons/icons/...` and makes
every real toast fall back to the gray placeholder while the test toast still
works.

Verify on the demo binaries, not in a game: copy the built DLL into `build/demo`,
start `overlay_demo.exe build/demo` (D3D11) or `dx12_demo.exe build/demo`
(D3D12), and capture a burst around the test toast (12 s / 8 s after start, then
every 6 s).

The capture helpers below are local-only: they live in the gitignored
`scripts/` on the maintainer's machine and are not committed, so a clone cannot
run them. The screenshots they produce are review material, not tests.

```powershell
scripts/capture-burst.ps1 -Title "Shortcut News overlay demo" -OutDir build/frames -Count 30 -IntervalMs 50 -DelayMs 500
scripts/contact-sheet.ps1 -InDir build/frames -Out build/sheet.png -Columns 5 -Scale 4
```

Both renderers share `draw_toasts`, so the D3D11 and D3D12 frames must match.

### Achievement art in the toast

The emulator schema rarely carries icons, so the panel supplies them. When it has
the Steam schema (API key) and the overlay is installed, it calls
`overlay_icons`, which writes `steam_settings\load_dlls\icons.json` with Steam
CDN URLs (https only, Steam hosts only, up to 500 entries). At startup the overlay
downloads the missing images through WinINet into
`icons\<apiname>.<ext>`: it checks the PNG/JPEG/GIF/WebP signature, caps a file
at 1 MB, uses 8 s timeouts, and only talks to Steam CDN hosts.
`state::icon_for` tries the schema first and then the cache. Schema icon paths
are untrusted: only a plain relative path that canonicalises inside
`steam_settings` is used; absolute, `..`, drive and UNC paths are refused and
`overlay.log` gets one `icons: rejected path` line per distinct value (at most
eight). `sample_icon` (Test toast) falls back to the first cached file. The
watcher re-checks the manifest every ~5 s and re-runs the download when it
changes; a toast without an icon also kicks a refresh for the next one.
`overlay.log` records `icons: manifest=N cached=N downloaded=N failed=N`.
Without a key or offline the toast keeps the gray placeholder.

### Plugin data folder and the custom sound

`backend/data.lua` owns `%APPDATA%\shcut-news` (see
`docs/ARCHITECTURE.md` §9). Two rules matter when changing it:

- Binary files (the WAV, icons) go through `data.write_binary`, which opens
  `io.open(..., "wb")`. `utils.write_file` is UTF-8 aware and would corrupt
  them; never route a WAV or an icon through `write_text`.
- JSON writes are staged: `write_json` writes `<name>.tmp` next to the target,
  then `replace_file` renames it into place; a failed write or flush of the
  temporary returns false before the rename. `os.rename` replaces the file on
  POSIX; the Windows CRT refuses, so the fallback renames the old file to
  `<name>.old`, renames the temporary into place and drops `.old` only after
  that rename succeeded. If the second rename fails the old file is restored;
  if even the restore fails the temporary is kept. A crash between the two
  renames, or that double failure, leaves the target missing and the previous
  bytes in `<name>.old`; the target comes back on the next successful write,
  but nothing cleans up the stale `.old` automatically. The old file is never
  deleted before the temporary lands, so a failed write does not destroy the
  previous copy, and a half-written `installs.json` or `achievements.json` is
  still impossible because the target is only ever replaced by a renamed
  temporary.

### Sound library

The sound is a library, not an upload. `backend/data.lua` seeds
`%APPDATA%\shcut-news\sounds\` from the plugin's `overlay\sounds\*.wav` the
first time the folder is missing, then never touches it again — a deleted preset
stays deleted. `sound_list` reads the folder, `sound_select` writes
`sound.json` (`{ "selected": "<file name>" }`) after checking the file exists
and is a plain `.wav` name, and `sound_get` returns the chosen file as base64
for the Steam-window toast (Millennium's bridge carries JSON, not binary).

The overlay does **not** keep a copy: `overlay/src/watch.rs` reads the same
`sound.json`, resolves `sounds\<selected>` and falls back to
`sounds\default.wav`; a missing file means silence, never a stale local WAV.
That is why `load_dlls` holds only the DLL, `overlay.json`, `icons.json` and
the icon cache — an old `notification.wav` is deleted on install and on status.

Tests: `tests/lua/backend_test.lua` covers the data root, the registry, the
library (list/select/seed/migration), the stale-file cleanup and the restore
path on stubbed modules; `tests/sound.test.mjs` covers the frontend answers.

## Emulator stores and migration

| Emulator | Saves and achievements |
|---|---|
| RUNE / CODEX | `%PUBLIC%\Documents\Steam\<RUNE or CODEX>\<appid>\remote\...` and `achievements.ini` |
| GSE / gbe_fork | `%APPDATA%\GSE Saves\<appid>\remote\...` and `achievements.json` |
| Official Goldberg | `%APPDATA%\Goldberg SteamEmu Saves\<appid>\remote\...` and `achievements.json` |

`overlay_status` returns both `saves` and `achievements` summaries. **Copy
saves** copies the `remote` tree into the Goldberg store, and **Migrate
achievements** merges unlocked entries into
`Goldberg SteamEmu Saves\<appid>\achievements.json`; both back up an existing
target file first and never change the source. DD2 uses numeric achievement API
names (`"1"`, `"2"`, ...), so the RUNE INI section keys map directly onto
Goldberg's JSON keys.

`gbe_fork` (Detanup01) is a maintained fork whose experimental build implements
`load_dlls`, but it keeps saves in `%APPDATA%\GSE Saves`. The overlay works with
it; only the save store differs, and the panel reads both.

A Unity repack keeps `steam_api64.dll` and `steam_settings` under
`<Game>_Data\Plugins\x86_64`. `find_emulator_dll` resolves that layout for the
repair, `read_local_schema` and the GSE identity; `overlay_install` still writes
`load_dlls` next to the exe because the `dxgi.dll` loader reads its own folder,
and disables GSE's experimental overlay in the DLL's `configs.overlay.ini`.
`read_local_schema` is the panel's definitions fallback (no key, offline or a
delisted game): it returns the array from `steam_settings\achievements.json`,
read-only, and never treats it as progress.

The overlay's toast title comes from the emulator's
`steam_settings\achievements.json`: `overlay_install` writes its absolute path
as `schemaPath` in `overlay.json` (a Unity repack keeps it under
`_Data\Plugins\x86_64`), and the overlay reads it before the loader-parent
fallback. A SteamAutoCrack/GSE install does not always write the file next to
the loader, so the panel's `icons.json` entry also carries
`displayName`/`description` and the overlay falls back to it
(`state::schema_entry`).

`overlay_install` also seeds `icons.json` from that schema: `images/<hash>.jpg`
maps to `https://shared.fastly.steamstatic.com/community_assets/images/apps/<appid>/<hash>.jpg`,
and the manifest write is atomic. The panel re-syncs it when the achievement
list signature changes (side panel and full page), then fetches the missing icons in the Steam page (CEF cache, `fetch` with a
canvas fallback) and sends them to `overlay_store_icons`, which validates and
writes `load_dlls\icons\` atomically. No external process is spawned. The
overlay's own prefetch stays as the fallback, retries missing icons once a
minute and resolves relative schema icons from the schema's own folder. The client toast skips its sound when
the in-game overlay is installed: the overlay plays the same file, and two
copies at once sound like a bug.

A RUNE/CODEX store declares its achievement list in
`[SteamAchievements] Count`. `emulator_probe` reports it as `declaredCount`;
zero means the emulator found no list and will never record an achievement, so
the panel suggests another crack (Goldberg/GSE) or SteamAutoCrack instead of
"wait for the first unlock". The count is read-only and comes from the same
fixed store path the reader uses.

A sibling DLL is only considered when the exe sits in an engine bin folder
(`Win64*`, `Bin`, `Binaries`, `x64`, `_storage_`). At a game root the parent is
the library, so a sibling game's `steam_api64.dll` + `steam_settings` is never
adopted; the repair and the local schema stay inside the game.

For DD2 specifically, copying the RUNE `remote` files into the Goldberg store did
not make the game accept them: it showed the first-launch language setup and
regenerated `data00-1.bin`, because the profile is tied to the emulator (and
account) that wrote it. RUNE runs with `#AccountId=0` in `Steam\steam_emu.ini`,
i.e. the anonymous SteamID64 `76561197960287930`; a GSE setup only sees those
saves when its `account_steamid` matches. Restoring the original
`steam_api64.dll` from `steam_api64.dll.o` brought the saves and the "Load last
save" menu back. The migration buttons are only offered when Goldberg is the
emulator that runs the game.

`emulators.write_earned` writes the store atomically: the JSON bytes go to
`<store>.tmp`, the handle's `write`/`close` results and the temporary's size are
checked, then the old store is moved to `<store>.old` and the temporary renamed
into place; a failed rename restores `.old`, and a failed temporary write leaves
the store untouched. `data_restore` and a successful achievement migration clear
the 20 s store cache after writing, so the panel's next 15 s poll reads the new
store.

### Launching a game for an overlay test

`steam.exe -applaunch <shortcut appid>` can resolve a non-Steam shortcut to a
different AppID and fail with `AppError_9` ("the game's configuration is
unavailable"). Launch the desktop shortcut instead:
`steam://rungameid/<shortcut id>`, where the id is the 64-bit form of the
shortcut AppID (`appid << 32`). County of Fortune, for example, is
`steam://rungameid/13838005983428739072` for shortcut AppID `3221911840`.
Starting the game's exe directly also loads the overlay, but it skips Steam's
launch path.

## Debugging

Plugin output goes to the Steam console, which is written to
`<Steam>\logs\webhelper_js.txt`:

```bash
grep "shortcut-news" "<Steam>/logs/webhelper_js.txt"
```

Only warnings and errors are logged by default. For the full trace, set the flag
in the Steam console and restart the client:

```js
localStorage.setItem("steam-shortcut-news.debug", "1")
```

Lua output goes to Millennium's plugin backend log, visible in its settings, not
to the text logs.

## Testing without Steam

```bash
node --input-type=module -e "import('./frontend/core/steam.ts').then(m => console.log(m.normalizeName('Kingdom Come: Deliverance II')))"
```

That is the same mechanism `pnpm test` uses, useful for checking one helper
while iterating. For a module with runtime imports, add the loader the same way:

```bash
node --import ./tests/helpers/register.mjs --input-type=module -e "import('./frontend/core/resolve.ts').then(m => console.log(typeof m.resolveShortcut))"
```

## Visual checks

The UI is verified by eye; there is no DOM harness for Steam's own components.
The screenshots in `build/` are ignored artifacts, not committed tests.

1. Build and install with `install.ps1 -Force`; Steam has to restart to pick up
   the new bundle. `scripts/open-plugin-settings.ps1` restarts Steam and opens
   Millennium → Plugins → Shortcut News → Configure for you (`-NoRestart` only
   navigates, `-Screenshot <path>` captures the client once the panel is open).
2. Millennium → Plugins → Shortcut News: Millennium renders the panel into a
   narrow right-hand column. Every control must be fully visible — the API key
   field, the language dropdown and the buttons ("Save and test", "Use client
   language"). Nothing may be clipped at the panel edge, and the panel must not
   repeat Millennium's own title.
3. Open the plugin page from the panel: the hero shows the game's Steam art,
   cover, title, AppID and stats; the tabs are segmented and stick while the
   panel scrolls; the content panel is the only scroll area; the sidebar search
   filters the shortcut list. Accents are neutral white; achievement progress
   and unlock dates are gold.
4. Achievements: the game-page right column is compact — summary, one featured
   unlock with its date, earned and locked icon rows with `+N`, "Мои
   достижения", and a collapsed "Служебное" with a gold dot when an action is
   available. On the plugin page's Achievements tab the filter, sort and search
   work and the groups carry counts; rare rows glow, the badge pulses and hover
   shimmers. Forcing `prefers-reduced-motion` leaves a static gold outline and
   no animation.
5. Overlay: `overlay_demo.exe build/demo` (D3D11) and
   `dx12_demo.exe build/demo` (D3D12) each show a test toast after ~12 s and
   both use the same `draw_toasts()`. Compare the card with
   `assets/readme/in-game-toast.jpg`; the shadow must be soft, not a hard
   plate, and must not touch the screen edge.
6. Steam captures (the same local-only helpers in `scripts/`, not committed):
   `scripts/capture-window.ps1 -Title "Steam" -Out <file>` plus
   `scripts/ui-click.ps1 -X <x> -Y <y>` to move around the client.

The rare treatment is CSS-only: `.scn-rare-row` draws a 7 s conic border and a
hover shimmer that loops while hovered; the shimmer lives in
`.scn-rare-shimmer` so the row can keep `overflow: visible` and show the
aura/rays. `.scn-rare-icon` pulses the aura (2.4 s); `.scn-rare-icon--rays`
turns twelve rays (14 s) with `inset: -16px` and a 63–96 % mask band, so they
start outside the icon. `.scn-rare-badge` pulses its dot. The
`prefers-reduced-motion` block replaces the moving border with a static gold
outline and hides the rays/shimmer; never add a JS timer. When changing any of
this, follow the project skill `.dsh/skills/svg-css-parity` (parity matrix,
geometry math, live hover check).

## CI

`.github/workflows/build.yml` has three jobs. The workflow token is
`contents: read`; only the release job raises it.

1. **build-overlay** (windows-latest): `cargo test` and `cargo build --release`,
   parses `install.ps1` and `scripts/open-plugin-settings.ps1` with the
   PowerShell AST parser, checks that `install.cmd` still invokes `install.ps1`,
   and dry-runs `install.ps1` (and its `-Uninstall` mode) against a scratch
   Steam folder, then stages the overlay DLL, the loader and the WAV as an
   artifact.
2. **build** (ubuntu-latest): downloads that artifact, runs a guard step that
   fails if any `uses:` is not a full 40-hex commit, guards version consistency
   (`package.json`, `plugin.json`, the `backend/steam.lua` User-Agent, the
   `README.md` release badge and the tag),
   installs pnpm 12 and Node 24, runs `pnpm install --frozen-lockfile`,
   `pnpm test`, a Lua syntax check with LuaJIT, `pnpm test:lua`,
   `pnpm run typecheck` and `pnpm run build`, then packages
   `build/steam-shortcut-news.zip` with `plugin.json`, `LICENSE`, `README.md`,
   `backend/`, `.millennium/` and `overlay/`, verifies every required
   entry (including every `overlay/sounds/*.wav` preset) and the single
   top-level folder, and uploads the plugin artifact.
3. **release** (ubuntu-latest, `needs: build`, tag-only via
   `startsWith(github.ref, 'refs/tags/v')`): the only job with `contents: write`;
   it checks out the tag, resolves `docs/releases/<version>.md`, fails when that
   file is missing, downloads the plugin artifact into `build/` and publishes
   the zip with `softprops/action-gh-release` using the notes file as
   `body_path`. Release notes are tracked; a tag without them cannot publish.

Every `uses:` is pinned to a full commit SHA with the version in a trailing
comment.

## Layout

```text
plugin.json              Millennium manifest; the name must match the folder
package.json             scripts and dependencies
backend/                 Lua backend
frontend/core/           logic, mostly free of Steam globals
frontend/components/     UI
frontend/index.tsx       plugin entry point
overlay/                 Rust overlay + dxgi loader + demo binaries
tests/                   Node suites, Lua suites, loader helpers, fixtures
docs/                    architecture, development, roadmap, release notes
assets/readme/           README hero, diagram and proof screenshots
install.ps1, install.cmd installer
.github/workflows/       CI
```
