# AGENTS.md — working rules for AI coding agents

This repository is a Steam plugin plus a native in-game overlay. Read this file
before your first change. It is written for any coding agent (DeepSeek Harness,
Codex, Claude Code, …); the rules are the same for all of them.

**Version:** 0.9.34 · **License:** MIT · **Platform:** Windows only

## 0. Quick start

1. Read this file, then §2 (map) and §6 (definition of done).
2. Confirm the code index: `codegraph_status`; then use `codegraph_explore`
   before `grep`/`read` (see §5).
3. Run the suites once to prove the tree is healthy:
   `pnpm install && pnpm test && pnpm run typecheck` and
   `lua tests/lua/run.lua`.
4. Claim the files you will touch (`claim_scope`), edit, then `release_scope`.
5. Finish with §6; update docs and `docs/releases/<version>.md` in the
   same change when behaviour changes.

## 1. What this project is

`steam-shortcut-news` is a [Millennium](https://steambrew.app) plugin for the
Steam desktop client. A non-Steam shortcut has no store page, so Steam draws an
empty "some information is missing" box instead of news and achievements. The
plugin fills that box, adds a right-column achievements panel, and can draw
achievement toasts inside the game.

Four parts, one release:

- **Frontend** — React/TypeScript (`frontend/`), bundled to
  `.millennium/Dist/index.js` by `pnpm run build`.
- **Backend** — Lua callables (`backend/`), loaded by Millennium inside Steam.
  It reads emulator stores (GSE, Goldberg, RUNE, CODEX, OnlineFix), proxies a
  small Steam Web API whitelist and installs the overlay files.
- **Overlay** — a Rust `cdylib` (`overlay/src/`) that hooks
  `IDXGISwapChain::Present` in a D3D11 or D3D12 game and draws achievement
  toasts.
- **Loader** — a dependency-free Rust `dxgi.dll` proxy (`overlay/loader/`) that
  loads the overlay into games whose emulator has no Goldberg `load_dlls` hook.

Releases are GitHub tags (`vX.Y.Z`); CI builds the zip and attaches it.

## 2. Repository map

| Path | What lives there |
| --- | --- |
| `backend/main.lua` | Plugin lifecycle, every frontend callable (30 entries in the returned table), file helpers, SteamID lookup |
| `backend/steam.lua` | Endpoint whitelist, TTL/negative cache, `api_get` transport, User-Agent |
| `backend/emulators.lua` | Five fixed store paths, newest-file choice, 20 s cache (longer than the panel's 15 s probe poll), `stamp` (file times only) |
| `backend/emulator_formats.lua` | Pure GSE/Goldberg JSON and RUNE/CODEX/OnlineFix INI parsing — no I/O |
| `backend/base64.lua` | Base64 encode/decode for the client toast sound and the icon bytes the page sends — pure, no I/O |
| `backend/data.lua` | The plugin's own data root (`%APPDATA%\shcut-news`), atomic JSON/binary writes, installs registry |
| `frontend/index.tsx` | Plugin entry: route, panel, window hooks, the single placement watcher |
| `frontend/components/page.tsx` | `/shortcut-news` full page: searchable shortcut sidebar, hero header with the game art and stats, segmented tabs, one content panel |
| `frontend/components/app-card.tsx` | The block inside the game page: inline in the placeholder or floating fallback |
| `frontend/components/achievements-side-panel.tsx` | Right-column panel: compact summary, featured unlock, earned/locked icon rows with `+N`, collapsed service disclosure |
| `frontend/components/achievements-view.tsx` | Full achievements tab: summary, filter/sort/search toolbar, grouped rows with unlock date-time and the rare treatment |
| `frontend/components/unlock-toast.tsx` | Steam-style client-window toast: queue, slide-in host, settings preview |
| `frontend/components/settings.tsx` | Settings panel: key, language, toggles, cache and reset actions |
| `frontend/core/api.ts` | Steam endpoints, payload types, `ApiResult`; the only module that builds URLs |
| `frontend/core/backend.ts` | Typed `callable(...)` bindings — every new backend function needs a line here. Every call is bounded: 15 s default, 25 s for `api_get`/`emulator_stamp`/`read_emulator_achievements`, 60 s for writes, with a trailing per-call override |
| `frontend/core/resolve.ts` | Shortcut → AppID matching, owned-games cache, achievements loader |
| `frontend/core/overlay.ts` | Overlay status/install/remove/test, icon sync, save and achievement migration |
| `frontend/core/ui-guards.ts` | Pure click/async ownership guards: `shouldReloadNews`, `stillOn`, and `achievementsLoadKey` (the panel's primitive dependency key) |
| `frontend/core/achievement-list.ts` | The achievement list model both surfaces render: rarity threshold, earned/locked groups, filters, concealed-text search and the four sort orders |
| `frontend/core/achievement-panel.ts` | The compact game-page panel model: the featured unlock, the earned/locked icon rows and their overflow |
| `frontend/core/emulator-fix.ts`, `emulator-schema.ts` | Read-only probe and the consent-gated `steam_settings\achievements.json` write |
| `frontend/core/local-schema.ts` | Reads the emulator's own `steam_settings\achievements.json` as the definitions fallback when Steam has no schema; maps icon hashes onto the CDN |
| `frontend/core/unlock-watch.ts`, `unlocks.ts` | 60 s stamp watcher, snapshot diff, event bus, duplicate suppression |
| `frontend/core/dom.ts`, `steam-layout.ts` | Placeholder detection/marking/restore; hashed Steam CSS-module lookup for the right column |
| `frontend/core/strings.ts` | EN + RU UI tables; every key must exist in both |
| `frontend/core/store.ts`, `use-store.ts`, `context.ts`, `library.ts`, `router.ts` | localStorage config/mappings, React bindings, Steam context, shortcuts, route; `saveConfig`/`saveMapping` answer `false` when storage refuses |
| `overlay/src/lib.rs` | `DllMain` (records `INSTANCE`, disables thread-library calls, spawns the gated init thread), `overlay_start` export, `start_once`, host-exe gate, hook install, watcher start, `deactivate()` |
| `overlay/src/hook.rs` | Present/Present1 detours from throwaway flip chains (D3D12 dummy first, D3D11 `FLIP_DISCARD` fallback), D3D12-only `ExecuteCommandLists` detour and queue capture |
| `overlay/src/render.rs` | Present dispatch, D3D11 + D2D toast renderer, HLSL toast shader |
| `overlay/src/dx12.rs` | Native D3D12 renderer: toast texture, own pipeline, one command list on the game's queue |
| `overlay/src/toast_image.rs` | Paints the toast into a WIC bitmap for the D3D12 (and future Vulkan) renderer |
| `overlay/src/state.rs` | `overlay.json` config, schema, toast queue, icon lookup |
| `overlay/src/watch.rs` | Emulator save polling, toast creation, test notifications |
| `overlay/src/icons.rs` | `icons.json` manifest, WinINet download, icon cache |
| `overlay/src/log.rs` | `crate::log::write` — the only logging path from the DLL |
| `overlay/src/bin/dx12_demo.rs`, `overlay_demo.rs` | Standalone renderers used to verify the D3D12/D3D11 path without a game |
| `overlay/loader/src/lib.rs` | `dxgi.dll` proxy: lazy init, all 20 export forwards (the two `DXGID3D10*` shims forward seven slots because their real arity is undocumented), overlay load and the `overlay_start` call |
| `tests/core.test.mjs` | Frontend core behaviour (Node test runner) |
| `tests/dom.test.mjs` | Fake-document tests for the placement helpers: placeholder finding/marking/restore and the right-column anchor |
| `tests/seen-news.test.mjs` | The unread marker: stored entries, prefix/date comparison, marking and storage refusal |
| `tests/manual-match.test.mjs` | The manual AppID decision: confirm / not-game / gated / failed |
| `tests/home-shelf.test.mjs` | Home shelf helpers: route gate, per-shortcut selection and the scrolling-column anchor |
| `tests/achievement-list.test.mjs` | The achievement list model: rarity threshold, earned/locked split, filters, concealed-text search and the four sort orders |
| `tests/achievement-panel.test.mjs` | The compact panel model: featured selection, the 8/6 row limits, overflow and the list-only mode |
| `tests/emulator-hint.test.mjs` | The service hint: RUNE/CODEX `Count=0` means "never recorded", not "wait for the first unlock"; `declaredCount` normalization |
| `tests/unlock-sound.test.mjs` | The client toast vs overlay sound, and the icon manifest's `displayName`/`description` fallback |
| `tests/local-schema.test.mjs` | The local schema fallback: icon-hash mapping, the backend answer, no-key lists and emulator progress next to them |
| `tests/ui-guards.test.mjs` | The pure click/async guards (`shouldReloadNews`, `stillOn`, `achievementsLoadKey`) |
| `tests/strings.test.mjs` | EN/RU completeness, formatter `SAMPLES`, failure text |
| `tests/sound.test.mjs` | WAV validation and the sound callable answers |
| `tests/rss.test.mjs` | The SteamDB feed parser: entities, RFC-822 dates, `build#<id>`, broken/empty XML, limit |
| `tests/loader.test.mjs` | Proves the TS test loader resolves every module with runtime imports |
| `tests/docs.test.mjs` | Doc guards: callable surface, `frontend/core` map, test-suite map, README release badge, installer toolchain, shipped sound presets |
| `tests/helpers/` | `register.mjs`, `ts-resolver.mjs`, `setup.mjs`, `steambrew-stub.mjs`, `react-stub.mjs`, `fake-dom.mjs` (a dependency-free fake document for the DOM suites) |
| `tests/lua/run.lua` | Byte-compiles every backend module, whitelist checks, wires the two Lua suites |
| `tests/lua/backend_test.lua` | Stateful backend tests on stubbed modules (cache, eviction, probe, context, io fallback, callable guards, atomic store write, GSE ini edit) |
| `tests/lua/emulator_formats_test.lua` | GSE/Goldberg JSON and INI parser tests + fixtures |
| `docs/` | Architecture, development, roadmap and `releases/` notes; `CONTRACTS-0.2.0.md` is historical |
| `.dsh/skills/` | Project-local DSH skills: `svg-css-parity` checks SVG → CSS animation parity (geometry, clipping, hover lifetime, reduced motion); `review-animations` is the fetched motion craft reference |
| `assets/readme/` | README hero and architecture SVGs plus two real proof screenshots |
| `install.ps1` / `install.cmd` | Dev installer: build, stage in `%TEMP%`, swap with two same-volume renames, backup under `%APPDATA%\shcut-news\backup\<version>`, refuses duplicate plugin folders, `-DryRun`, and `-Uninstall` (keeps the data root by default, prints where it is, `-PurgeData` deletes it) |
| `.github/workflows/build.yml` | CI: overlay build, AST parse of both PowerShell scripts plus install/uninstall dry runs, tests, version guard (including the README badge text and alt text), package; read-only token, SHA-pinned actions, tag-only release job publishing `docs/releases/<version>.md` via `body_path` |
| `docs/releases/<version>.md` | Release notes, tracked; the tag job publishes this file as the GitHub release body |

## 3. The callable surface

`backend/main.lua` returns one table. Millennium registers the backend's
**global** functions as callables, so a function must be a global **and** be
listed in the returned table. A table-only entry is unreachable
(`function not found: cache_clear`, 0.9.17) and a global missing from the table
is unreachable on older builds — both bugs shipped. The table currently
exports:

```text
log_frontend  api_get  cache_clear  get_context
read_emulator_achievements  emulator_stamp  emulator_probe  emulator_write_schema
read_local_schema
overlay_status  overlay_install  overlay_remove  overlay_test  overlay_icons
overlay_store_icons
overlay_migrate_saves  overlay_migrate_achievements  overlay_refresh
sound_list  sound_select  sound_get
data_status  data_clear  data_restore
version_get  version_set  version_list
on_frontend_loaded  on_load  on_unload   (Millennium lifecycle, not frontend callables)
```

`frontend/core/backend.ts` mirrors the first twenty-seven; `overlay.ts`,
`emulator-fix.ts`, `context.ts`, `api.ts` and `resolve.ts` are their only
callers. Adding a callable means: Lua function → table entry → `backend.ts`
binding → caller → test. The returned table wraps every frontend callable so a
raise answers JSON instead of reaching Millennium's bridge (`cache_clear`
answers `0`); the three lifecycle entries are not wrapped.

## 4. Documentation: read before you write

Read in this order, and re-read the relevant section before changing behaviour:

1. `README.md` — user-facing behaviour, install, configuration, limitations.
2. `docs/ARCHITECTURE.md` — modules, data flow, caches, Steam hooks, storage.
3. `docs/DEVELOPMENT.md` — toolchain, tests, overlay internals, emulator layout.
4. `docs/ROADMAP.md` — what changed in each release and why.
5. `docs/releases/<version>.md` — the current release notes (tracked).

Documentation is part of the deliverable: if behaviour changes, update the
relevant doc **and** the release notes in the same change.

## 5. CodeGraph

The project is indexed (`.codegraph/` at the repo root). Use CodeGraph before
`grep`/`glob`/`read` when you need to find or understand code:

- `codegraph_status` — confirm the index exists and is current.
- `codegraph_explore` — natural-language query ("overlay install flow",
  "emulator save stores"); returns verbatim source and call paths in one call.
- `codegraph_sync` — after editing source files, so later queries see the change.
- `codegraph_init` — only once, if `codegraph_status` says `initialized: false`.

Do not re-verify CodeGraph results with `grep`: they come from a full AST parse.
Fall back to `read`/`grep` only for files CodeGraph omits (large data files,
generated bundles, `node_modules`, Markdown).

Useful queries: `"overlay install and status flow"`, `"toast watcher and queue"`,
`"emulator store parsing"`, `"achievements model merge"`, `"placement watcher"`.

## 6. Commands and the definition of done

Run from the repository root unless noted.

| What | Command |
| --- | --- |
| Install JS deps (once) | `pnpm install --frozen-lockfile` |
| Frontend tests | `pnpm test` |
| TypeScript | `pnpm run typecheck` |
| Bundle the plugin | `pnpm run build` |
| Lua tests (no LuaJIT needed) | `lua tests/lua/run.lua` |
| Lua tests (CI parity) | `pnpm test:lua` (needs `luajit`) |
| Lua syntax | `for f in backend/*.lua; do luac -p "$f"; done` |
| Rust tests | `cargo test --workspace --manifest-path overlay/Cargo.toml --release` |
| Rust build | `cargo build --workspace --manifest-path overlay/Cargo.toml --release` |
| Stage the overlay for the installer | `cp overlay/target/release/{shortcut_news_overlay,dxgi}.dll overlay/` |
| Installer syntax | `powershell -NoProfile -Command "$errors=$null; [void][System.Management.Automation.Language.Parser]::ParseFile((Resolve-Path 'install.ps1'),[ref]$null,[ref]$errors); if ($errors.Count) { foreach ($e in $errors) { Write-Host $e.Message }; exit 1 }"` |
| Installer smoke check | `install.ps1 -DryRun` and `install.ps1 -Uninstall -DryRun` from PowerShell (`install.cmd` forwards both) — print every path and action, change nothing, work while Steam is open |
| Version consistency | `package.json`, `plugin.json`, the `backend/steam.lua` UA and the `README.md` release badge (text and alt text) must all say the tag version |
| Documentation guards | `node --test tests/docs.test.mjs` (also run by `pnpm test`) — callable surface, `frontend/core` map, test-suite map, README badge, installer toolchain, shipped sound presets |

Environment notes: Node 24+ (CI uses 24; Node 26 prints a harmless
`DEP0205` warning), pnpm 12, Lua 5.1/LuaJIT, stable Rust with the MSVC target.
The overlay only builds and runs on Windows. The installer-syntax row is a
cmd.exe command: `$errors` must reach PowerShell unexpanded, so run it from
cmd.exe, or single-quote the payload in bash. A shell that expands `$errors`
makes the check fail on a good file.

A change is done only when **all** of these hold:

1. Every suite above passes (do not report a subagent's "tests pass" without
   running them yourself).
2. `pnpm run typecheck` and `pnpm run build` are clean.
3. New behaviour has a test: Lua checks in `tests/lua/backend_test.lua`, Node
   tests in `tests/core.test.mjs` or a new `tests/<area>.test.mjs`, Rust unit
   tests next to the code.
4. Every new user-visible string exists in **both** EN and RU
   (`frontend/core/strings.ts`), and every new formatter has an entry in
   `SAMPLES` in `tests/strings.test.mjs`.
5. Docs and release notes describe the new behaviour.
6. The final `git diff` was read end to end (no stray files, no debug code, no
   secrets, no absolute local paths, no build artifacts).

## 7. Recipes

**Add a backend callable.** Write the function in `backend/main.lua`, add it to
the returned table, add a typed binding in `frontend/core/backend.ts`, call it
from the owning `frontend/core` module, and add a check to
`tests/lua/backend_test.lua`.

**Add a UI string.** Add the key to both `en` and `ru` in
`frontend/core/strings.ts`; `pnpm test` fails if one is missing. Formatters need
a `SAMPLES` entry in `tests/strings.test.mjs`.

**Add a setting.** Extend the config type and sanitiser in
`frontend/core/store.ts`, the default in the same file, the control in
`frontend/components/settings.tsx`, both string tables, the README table and
`docs/ARCHITECTURE.md` storage section.

**Add a test.** Create `tests/<area>.test.mjs` (glob-picked automatically) or
extend an existing suite. Use `node:test` and `node:assert/strict`; stub every
backend call with `setCallable`/`resetCallables`; no new dependencies.

**Touch the overlay.** Build both DLLs, copy them into `overlay/`, run the demo
binaries first (`dx12_demo.exe <folder>`, `overlay_demo.exe`), then a real game
(§9). Never debug D3D12 by blocking the game's present thread.

## 8. Code review checklist

When reviewing (yours or a subagent's) diff:

- **Backend callables are exported.** Check the returned table in
  `backend/main.lua`, not only the function definition.
- **Files are written byte-exactly.** DLLs, WAVs and images go through a
  size-checked/binary-safe helper; never `read_text`/`write_text` a binary.
- **No writes outside the plugin's storage.** The allowed targets are
  `steam_settings\achievements.json`, `steam_settings\load_dlls\*`, one
  `dxgi.dll` in the game root (only for emulators without `load_dlls`), the
  plugin's own `%APPDATA%\shcut-news\*`, and two narrow exceptions:
  `steam_settings\steam_appid.txt` only while the schema is being created and
  only when it is missing (never overwriting it), and
  `steam_settings\configs.overlay.ini` for GSE only, only to set
  `enable_experimental_overlay=0`; a failed edit fails the install with
  `write-failed`. Never touch `steam_api64.dll`, emulator DLLs, saves or
  Steam's database.
- **No secrets in logs.** The backend redacts `key`, `access_token` and `token`.
- **Strings stay in sync** and the RU table is a translation, not a copy.
- **Version bumps touch all four places** — `package.json`, `plugin.json`, the
  `backend/steam.lua` User-Agent and the `README.md` release badge (text and
  alt text) — and match the release tag.
- **Tests assert behaviour, not implementation details** (no snapshots of log
  text, no assertions on Steam's hashed class names).
- **The UI never invents data.** Unknown ownership, an empty store and a failed
  request are three different states; `null` is not `false`.

## 9. Project invariants and known traps

**Overlay / D3D12**

- The overlay draws D3D11 and D3D12. Vulkan games still keep the Steam-client
  toast until the 0.10.0 layer lands.
- The flip `Present` class is hooked through a throwaway dummy chain: a D3D12
  device, queue and flip chain first (the queue carries the
  `ExecuteCommandLists` detour), then a D3D11 `FLIP_DISCARD` dummy for the same
  class when `D3D12CreateDevice` fails. Only the D3D12 backend detours the
  queue, and a failed queue detour only logs — it must not tear down the
  Present hook. `SHORTCUT_NEWS_NO_D3D12=1` forces the D3D11 fallback for
  testing.
- Never rewrite a swap chain vtable (DD2 treated that as tampering), never
  create a second render device or queue (DD2 removed the device), and never
  block the game's present thread on a fence. The D3D12 renderer borrows the
  device from the presented back buffer and never calls `D3D12CreateDevice`;
  captured queues are owned COM references (max 8, deduplicated), released when
  the device changes (detected from the back buffer) or a draw fails, and a
  table with no acceptable queue is cleared before the next attempt. A queue
  that belongs to another device is never used. It submits one command list to
  the game's own queue and skips the frame while the previous one is still
  executing.
- A D3D12 draw also needs `IASetPrimitiveTopology` on the command list: the
  pipeline state only names the topology *type*, and without it the quad
  silently rasterises nothing while clears still work.
- Present is detoured as a function (`retour`) from throwaway swap chains, one
  per swap chain class, before the game creates its own. Rewriting a prologue
  freezes other threads (`ThreadFreeze`).
- Publish a detour's trampoline before the detour is enabled: `retour` builds it
  in `RawDetour::new`, store it, then call `enable()`, and resume the frozen
  threads only after both. A `Present` in that window would answer `E_FAIL`; a
  failed enable must clear the store again so a retry starts from the same state.
- `ThreadFreeze` reads the whole toolhelp snapshot first, advances it exactly
  once per thread and reserves its handle list before the first `SuspendThread`:
  no thread is opened twice and nothing allocates while the process is frozen.
- The D3D11/D2D renderer is dropped and rebuilt after `D2DERR_RECREATE_TARGET`,
  `DXGI_ERROR_DEVICE_REMOVED`/`RESET` or a presented device pointer that differs
  from the cached one. A transient draw error only logs.

**Loader**

- The loader is `dxgi.dll` in the game root. It must never overwrite a foreign
  `dxgi.dll` (ReShade), only 64-bit games, and it must keep forwarding all
  system `dxgi.dll` exports (20).
- Some engines load it from `_storage_` — the overlay is then found next to the
  exe (fallback in `overlay_path`).
- RUNE keeps the genuine Valve `steam_api64.dll` and substitutes
  `Steam\steamclient64.dll`; it has no `load_dlls`. That is why the proxy exists.
- `DllMain` records the module handle, disables thread-library calls and spawns
  the init thread; that thread's first statement is a `LoadLibraryW(kernel32)` +
  `FreeLibrary` gate that parks until `DllMain` returns, so COM and D3D work
  never run under the loader lock. The proxy calls the `overlay_start` export
  right after loading; both paths meet in `start_once`, where a non-blocking
  claim decides the winner and the loser returns. The log line says
  `init: via loader export` or `init: via DllMain thread`.
- The two `DXGID3D10CreateDevice`/`DXGID3D10CreateLayeredDevice` shims forward
  seven slots because the target arity is undocumented (Wine uses seven for
  `CreateDevice`, OptiScaler five for `CreateLayeredDevice`); on x64 extra slots
  are ignored, while a four-slot stub hands the caller a garbage out-pointer.

**Emulator stores**

- GSE/Goldberg key stores by the AppID the game process saw, which for a
  shortcut is the shortcut AppID; the panel reads both the real and shortcut
  AppID. Read-only, always.
- A Unity repack keeps `steam_api64.dll` and `steam_settings` under
  `<Game>_Data\Plugins\x86_64`; the emulator reads that folder, not the exe's.
  `find_emulator_dll` resolves it for the repair, the local schema reader and
  the GSE identity; `overlay_install` keeps `load_dlls` next to the exe for the
  `dxgi.dll` loader and disables GSE's experimental overlay in the DLL's
  `steam_settings\configs.overlay.ini`.
- The repair writes `steam_settings\achievements.json` and, only while creating
  it, a missing `steam_settings\steam_appid.txt`; it never overwrites an
  existing file and records the decision per shortcut.
- A RUNE/CODEX store that declares `[SteamAchievements] Count=0` will never
  record an achievement for that game. The probe reports `declaredCount`, and
  the panel says so and points at another crack / SteamAutoCrack instead of
  "wait for the first unlock".
- A sibling emulator folder must prove ownership (`steam_emu.ini` or
  `steam_settings`), and is only considered when the exe sits in an engine bin
  folder (`Win64*`, `Bin`, `Binaries`, `x64`, `_storage_`). At a game root the
  parent is the library, so a sibling game's DLL is never adopted; a bare
  `steam_api64.dll` in another library folder is not the emulator, and the
  repair refuses with `no-emulator`.
- RUNE saves are tied to the emulator/account that wrote them; copying them into
  the Goldberg store does not work (verified on DD2). The migration buttons are
  only offered when Goldberg/GSE is the running emulator.
- `data_restore` writes the plugin's copy back into the Goldberg/GSE store with
  a `.bak-<time>` backup and refuses when the running emulator is neither. It
  is the only path that writes an achievement store, and it is always a button
  the player presses. The write itself is atomic: JSON bytes go to a temporary,
  the handle's write/close results and the temporary's size must all prove the
  bytes, then the old store is parked as `.old` and restored when the swap
  fails.
- `emulators.lua` caches one answer per AppID for 20 s — longer than the panel's
  15 s probe poll, so a poll hits the cache instead of re-reading five stores.
  `data_restore` and a successful achievement migration clear it after writing,
  so the next read sees the new store.

**Toast icon pipeline**

- `overlay_install` seeds `load_dlls\icons.json` from the emulator's own
  schema (`images/<hash>.<ext>` → the Steam CDN); the panel re-syncs by a
  signature of the achievement list, not once per AppID. The manifest write is
  atomic.
- The panel and the full page fetch the manifest's missing icons through the
  Steam page (CEF cache, `fetch` with a canvas fallback) and send the bytes to
  `overlay_store_icons`; the backend checks the name, magic bytes and 1 MB cap
  and writes `load_dlls\icons\` atomically. No external process is spawned, so
  no console window appears. A view loaded for another game is never synced
  (the page/panel keep a view-owner key), the backend rejects a payload whose
  `steamAppId` differs from the manifest's `appid`, and a new manifest prunes
  cached images it does not list. The overlay's own prefetch stays as the
  fallback and retries missing icons once a minute; the in-flight flag resets
  even on a panic.
- Schema icon paths are untrusted: only a plain relative path that canonicalises
  inside `steam_settings` is used; absolute, `..`, drive and UNC paths are
  refused (one log line per distinct value, max 8) and the CDN cache is the
  fallback. Relative schema icons resolve from the schema's own folder (a
  nested `_Data\Plugins\x86_64\steam_settings`), not from the loader's parent.
- The watcher re-checks the manifest every ~5 s, so a sync during play is picked
  up without a restart. Without an API key/offline the gray placeholder stays.
- Toast text is laid out, not cut: every text block is a DirectWrite layout with
  wrapping, character trimming and an ellipsis inside an axis-aligned clip
  (`TOAST_W` 340 × `TOAST_H` 108). Never draw toast text with `NO_WRAP`.
- The notification sound lives only in `%APPDATA%\shcut-news\sounds`; the
  overlay reads `sound.json` on every toast. Never copy a WAV into `load_dlls`:
  a stale copy keeps playing after the player changes the sound.
- Only one surface plays the sound. The client toast skips it when the in-game
  overlay is installed (`UnlockEvent.overlay`), because the overlay plays the
  same file. The toast itself still appears in the Steam window.
- The overlay's toast title comes from `steam_settings\achievements.json`; when
  that file is missing (a SteamAutoCrack/GSE install does not always write one),
  the `icons.json` entry's `displayName`/`description` is the fallback, so the
  title is never the raw API name. `overlay_install` writes `schemaPath` into
  `overlay.json` (the emulator's settings dir, e.g.
  `_Data\Plugins\x86_64\steam_settings\achievements.json`); the overlay reads it
  first and falls back to the loader's parent.
- The first successful read of an emulator store is not automatically history:
  entries inside the freshness window (10 min overlay, 15 min client) and
  entries of a store that did not exist at watch start stay fresh and toast;
  older entries become the baseline. This is what makes the first GSE/RUNE
  unlock visible when that unlock created the store file. A store that appears
  later is detected by `absent`/`startedEmpty`; entries without a timestamp are
  news only for such a new store.
- A toast keeps the achievement API name (`icon_name`) and `active_toasts`
  retries `icon_for` every frame while the icon is missing: the first unlock can
  be created before the schema/icon cache is ready, and the toast must gain its
  art later. Logs: `watch: toast <name> icon=<path|none>`, `watch: test
  icon=<path|none>`.
- `cached_icon(name)` takes the **module directory** (`load_dlls`), not
  `cache_dir()`; `cached_icon_in` appends `icons` once. A double `icons`
  segment silently disables every real toast icon while the test toast
  (`first_cached_icon`) still works. The module directory is a `RwLock` so a
  test can set it; the tests that publish a config take a shared test lock.

**Millennium / Steam**

- Millennium's Lua HTTP body is transported through a JSON RPC. Do not download
  binary files through `http.get`; use the overlay (WinINet) or a process that
  writes bytes directly.
- One plugin folder in `millennium\plugins`. A leftover
  `steam-shortcut-news.old-*` copy makes Steam fail to start (0.7.3 incident).
  `install.ps1` refuses to run when it finds more than one
  `steam-shortcut-news*` folder there (or a single one under another name) and
  keeps its staging, swap and rollback copies outside the scan path.
- `install.ps1` must copy every shipped overlay file, including
  `overlay\dxgi.dll`; it refuses to run while Steam is open unless `-Force`.
  `-Uninstall` removes only `<Steam>\millennium\plugins\steam-shortcut-news`,
  keeps `%APPDATA%\shcut-news` by default (printing where it is) and deletes it
  only with `-PurgeData`; it never touches a game folder.
- The API key lives unencrypted in the Steam client's localStorage and is only
  sent to `api.steampowered.com`; cache entries are split per API key by a
  non-reversible fingerprint, log lines are redacted, and the raw key is never
  stored or logged.
- `loginusers.vdf` may omit `MostRecent "1"` (newer clients). `get_context`
  falls back to the only account, the newest `timestamp`, then `AutoLogin "1"`;
  a stray `MostRecent` outside an account block is ignored. A valid key must
  not answer "account not found" on such a file.

**Environment**

- Transient `ReplaceFileW EIO` (Win32 1175) happens on this filesystem — retry
  the edit instead of assuming a real failure.
- MSYS quirks: no `unzip` (use `tar -tf`), `tasklist //FI` is invalid (use
  PowerShell `Get-Process`), drive-less `/tmp` is not a Windows path.
- `pnpm test:lua` needs LuaJIT; `lua tests/lua/run.lua` is the fallback and runs
  the same checks under Lua 5.1.

**Test beds**

- County of Fortune (`D:\Games\County of Fortune v0.1.20s\...`, DX11, GSE) for
  the D3D11 toast; DD2 (`D:\Games\Dragons Dogma 2`, DX12, RUNE) for the D3D12
  toast — launch it through its Steam shortcut, never `DD2.exe` directly.
- `overlay/target/release/dx12_demo.exe <folder>` renders a flip-model D3D12
  frame; `overlay_demo.exe` is the D3D11 one.
- Logs: `overlay.log`, `overlay-loader.log` in `steam_settings\load_dlls`.
- Restore any game folder you touched (remove `dxgi.dll` and test files).

**Never commit build artifacts**: `overlay/target/`, `overlay/*.dll`,
`build/`, `.millennium/` and `node_modules/` are gitignored on
purpose.

## 10. Working with agents

Agent Teams / subagents are useful for independent slices, but this repository
is small enough that a wrong parallel split costs more than it saves.

1. **One owner per file.** Split by disjoint scopes (e.g. `overlay/` vs
   `backend/` vs `frontend/`), never by task type over the same files.
2. **Claim scopes** before editing (`claim_scope`) and release them when done.
3. **Parallelise only independent work.** Rust loader, Lua backend and TS panel
   can be parallel; "fix the overlay install flow" touches all three and must be
   sequential.
4. **Verify subagent output.** Subagents share the filesystem and can report
   success they did not achieve. Re-run the suites and read the diff.
5. **Subagents do not commit, tag or release.** The root agent owns git, version
   bumps, the release and the final verification.
6. **Give subagents a self-contained brief**: exact paths, commands, acceptance
   criteria, and what not to touch.
7. **Stop and integrate** when a subagent's slice lands: run the full suite, fix
   the seams, then continue.

## 11. Release process

1. Bump the version in `package.json`, `plugin.json` and the `USER_AGENT` in
   `backend/steam.lua` (all three must match), and the release badge and its
   alt text in `README.md`.
2. Write `docs/releases/<version>.md` (tracked; honest: what changed, what
   does not work, how to remove it). The tag-only release job publishes this
   file as the GitHub release body and fails when it is missing.
3. Update `README.md`, `docs/ARCHITECTURE.md`, `docs/DEVELOPMENT.md`,
   `docs/ROADMAP.md`.
4. Run every suite from §6 and the manual checks you can (D3D11 toast, D3D12
   toast in DD2, `install.ps1`).
5. `git add -A && git commit`, `git tag vX.Y.Z`, `git push origin main`,
   `git push origin vX.Y.Z`.
6. Wait for CI (`gh run watch <id> --exit-status`). The release job publishes
   `docs/releases/<version>.md` as the release body; check it with
   `gh release view vX.Y.Z`.
7. Verify the release zip contains `overlay/shortcut_news_overlay.dll`,
   `overlay/dxgi.dll`, every `overlay/sounds/*.wav` preset (`default.wav`,
   `mathwave.wav`, `mathwave-2.wav`), `backend/main.lua`,
   `.millennium/Dist/index.js`, `README.md` and `LICENSE`.
8. Restore any game folder you tested in.

## 12. Style

- Code comments and docs in English; user-facing strings in EN and RU.
- Lua: 4 spaces, `local` helpers before use, `pcall` around anything that can
  throw, always answer JSON, never let a callable raise.
- TypeScript: strict mode, small pure helpers in `frontend/core/`, no `any` in
  new public types, erasable syntax only (the Node test runner strips types).
- Rust: no new dependencies in `overlay/loader`; keep the overlay dependency set
  small; log through `crate::log::write`, never `println!` from the DLL.
- Commit messages follow the existing log: `feat(overlay): …`, `fix(backend): …`,
  `docs: …`, `chore: …`, `ci(overlay): …`.
