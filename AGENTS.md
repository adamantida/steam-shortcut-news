# AGENTS.md — rules for AI coding agents

This repository is a Steam plugin plus a native in-game overlay. Read this file
before your first change. It is written for any coding agent (DeepSeek Harness,
Codex, Claude Code, …); the rules are the same for all of them.

## 1. What this project is

`steam-shortcut-news` is a [Millennium](https://steambrew.app) plugin for the
Steam client:

- **Frontend** — React/TypeScript (`frontend/`), bundled to `.millennium/Dist/index.js`
  by `pnpm run build`.
- **Backend** — Lua callables (`backend/`), loaded by Millennium inside Steam.
  It reads emulator stores (GSE, Goldberg, RUNE, CODEX), proxies a small Steam
  Web API whitelist and installs the overlay files.
- **Overlay** — a Rust `cdylib` (`overlay/src/`) that hooks
  `IDXGISwapChain::Present` in a D3D11 or D3D12 game and draws achievement
  toasts.
- **Loader** — a dependency-free Rust `dxgi.dll` proxy (`overlay/loader/`) that
  loads the overlay into games whose emulator has no Goldberg `load_dlls` hook.

Releases are GitHub tags (`vX.Y.Z`); CI builds the zip and attaches it.

## 2. Repository map

| Path | What lives there |
| --- | --- |
| `backend/main.lua` | Every frontend callable (`overlay_*`, `emulator_*`, `get_context`, …) and the file helpers |
| `backend/emulators.lua` | Emulator save/achievement stores, migration, `save_dirs` |
| `backend/emulator_formats.lua` | GSE/Goldberg JSON and RUNE/CODEX INI parsing |
| `backend/steam.lua` | HTTP whitelist, TTL cache, `api_get` transport |
| `frontend/core/overlay.ts` | Overlay status/install/remove/test, icon sync, migration calls |
| `frontend/core/backend.ts` | Typed `callable(...)` bindings — every new backend function needs a line here |
| `frontend/core/strings.ts` | EN + RU UI tables; every key must exist in both |
| `frontend/components/achievements-side-panel.tsx` | The right-column panel (overlay, saves, achievements) |
| `overlay/src/lib.rs` | `DllMain`, host-exe gate, hook install, watcher start |
| `overlay/src/hook.rs` | Present/Present1 and `ExecuteCommandLists` detours, queue capture, `deactivate()` |
| `overlay/src/render.rs` | Present dispatch, D3D11 + D2D toast renderer, HLSL toast shader |
| `overlay/src/dx12.rs` | Native D3D12 renderer: toast texture, own pipeline, one command list on the game's queue |
| `overlay/src/toast_image.rs` | Paints the toast into a WIC bitmap for the D3D12 (and future Vulkan) renderer |
| `overlay/src/state.rs` | `overlay.json` config, schema, toast queue, icon lookup |
| `overlay/src/watch.rs` | Emulator save polling, toast creation, test notifications |
| `overlay/src/icons.rs` | `icons.json` manifest, WinINet download, icon cache |
| `overlay/loader/src/lib.rs` | `dxgi.dll` proxy: lazy init, export forwarding, overlay load |
| `tests/core.test.mjs` | Frontend core tests (Node test runner) |
| `tests/loader.test.mjs` | Proves the TypeScript test loader (`tests/helpers/register.mjs`) resolves every module |
| `tests/lua/backend_test.lua` | Stateful backend tests on stubbed modules |
| `tests/lua/emulator_formats_test.lua` | GSE/Goldberg JSON and RUNE/CODEX INI parsing tests |
| `tests/strings.test.mjs` | EN/RU completeness and formatter samples |
| `docs/` | Architecture, development and roadmap docs |
| `install.ps1` / `install.cmd` | Dev installer: build, stage, swap the plugin folder in Steam |
| `.github/workflows/build.yml` | CI: overlay build, tests, package, release asset |

## 3. Documentation: read before you write

Read in this order, and re-read the relevant section before changing behaviour:

1. `README.md` — user-facing behaviour and limitations.
2. `docs/ARCHITECTURE.md` — how the pieces fit (panel, backend, overlay, loader).
3. `docs/DEVELOPMENT.md` — build, test, local install, emulator layout, overlay internals.
4. `docs/ROADMAP.md` — what changed in each release and why.
5. `build/release-notes-<version>.md` — the current release notes (local file, not in git).

Documentation is part of the deliverable: if behaviour changes, update the
relevant doc **and** the release notes in the same change. `docs/CONTRACTS-0.2.0.md`
is historical — do not treat it as current.

## 4. CodeGraph

The project is indexed (`.codegraph/` at the repo root). Use CodeGraph before
`grep`/`glob`/`read` when you need to find or understand code:

- `codegraph_status` — confirm the index exists and is current.
- `codegraph_explore` — natural-language query ("overlay install flow", "emulator
  save stores"); returns verbatim source and call paths in one call.
- `codegraph_sync` — after editing source files, so later queries see the change.
- `codegraph_init` — only once, if `codegraph_status` says `initialized: false`.

Do not re-verify CodeGraph results with `grep`: they come from a full AST parse.
Fall back to `read`/`grep` only for files CodeGraph omits (large data files,
generated bundles, `node_modules`).

## 5. Commands and the definition of done

Run from the repository root unless noted.

| What | Command |
| --- | --- |
| Install JS deps (once) | `pnpm install` |
| Frontend tests | `pnpm test` |
| TypeScript | `pnpm run typecheck` |
| Bundle the plugin | `pnpm run build` |
| Lua tests | `lua tests/lua/run.lua` (CI uses `pnpm test:lua` with luajit) |
| Lua syntax | `for f in backend/*.lua; do luac -p "$f"; done` |
| Rust tests | `cargo test --workspace --manifest-path overlay/Cargo.toml --release` |
| Rust build | `cargo build --workspace --manifest-path overlay/Cargo.toml --release` |
| Installer syntax | `powershell -NoProfile -Command "[void][System.Management.Automation.Language.Parser]::ParseFile((Resolve-Path 'install.ps1'),[ref]$null,[ref]$null)"` |
| Version consistency | `package.json`, `plugin.json` and `backend/steam.lua` UA must all say the tag version |

A change is done only when **all** of these hold:

1. Every suite above passes (do not report a subagent's "tests pass" without
   running them yourself).
2. `pnpm run typecheck` and `pnpm run build` are clean.
3. New behaviour has a test: Lua checks in `tests/lua/backend_test.lua`, Node
   tests in `tests/core.test.mjs`, Rust unit tests next to the code.
4. Every new user-visible string exists in **both** EN and RU (`strings.ts`), and
   every new formatter has an entry in `SAMPLES` in `tests/strings.test.mjs`.
5. Docs and release notes describe the new behaviour.
6. The final `git diff` was read end to end (no stray files, no debug code, no
   secrets, no absolute local paths).

## 6. Code review checklist

When reviewing (yours or a subagent's) diff:

- **Backend callables are exported.** A function defined in `backend/main.lua`
  but missing from the returned table is unreachable from the frontend. This
  bug shipped once (migration callables in 0.7.3) — check the table.
- **Files are written byte-exactly.** DLLs, WAVs and images go through a
  size-checked/binary-safe helper; never `read_text`/`write_text` a binary.
- **No writes outside the plugin's storage.** The allowed targets are
  `steam_settings\achievements.json`, `steam_settings\load_dlls\*` and, for
  emulators without `load_dlls`, one `dxgi.dll` in the game root. Never touch
  `steam_api64.dll`, emulator DLLs, saves or Steam's database.
- **No secrets in logs.** The backend redacts `key`, `access_token` and `token`.
- **Strings stay in sync** and the RU table is a translation, not a copy.
- **Version bumps touch all three files** and match the release tag.
- **Tests assert behaviour, not implementation details** (no snapshots of log text).

## 7. Working with agents

Agent Teams / subagents are useful for independent slices, but this repository
is small enough that a wrong parallel split costs more than it saves.

Rules:

1. **One owner per file.** Split by disjoint scopes (e.g. `overlay/` vs
   `backend/` vs `frontend/`), never by task type over the same files.
2. **Claim scopes** before editing when the harness supports it (`claim_scope`),
   and release them when done.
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

## 8. Project invariants and known traps

- **The overlay draws D3D11 and D3D12.** Vulkan games still keep the
  Steam-client toast until the 0.9.0 layer lands. Never rewrite a swap chain
  vtable (DD2 treated that as tampering), never create a second `ID3D12Device`
  or queue (DD2 removed the device), and never block the game's present thread
  on a fence — the D3D12 path submits one command list to the game's own queue
  and skips the frame while the previous one is still executing. A D3D12 draw
  also needs `IASetPrimitiveTopology` on the command list: the pipeline state
  only names the topology *type*, and without it the quad silently rasterises
  nothing while clears still work.
- **The loader is `dxgi.dll` in the game root.** It must never overwrite a
  foreign `dxgi.dll` (ReShade), only 64-bit games, and it must keep forwarding
  all system `dxgi.dll` exports. Some engines load it from `_storage_` — the
  overlay is then found next to the exe (fallback in `overlay_path`).
- **RUNE keeps the genuine Valve `steam_api64.dll`** and substitutes
  `Steam\steamclient64.dll`; it has no `load_dlls`. That is why the proxy exists.
- **The toast icon pipeline**: panel → `overlay_icons` writes
  `load_dlls\icons.json` (https, Steam CDN hosts only) → overlay downloads with
  WinINet into `load_dlls\icons\<apiname>.<ext>` → `state::icon_for` falls back
  to the cache. The watcher re-checks the manifest every ~5 s, so a sync during
  play is picked up without a restart. Without an API key/offline the gray
  placeholder stays.
- **Toast text is laid out, not cut.** Every text block is a DirectWrite layout
  with wrapping, character trimming and an ellipsis inside an axis-aligned clip
  (`TOAST_W` 340 × `TOAST_H` 108). Never draw toast text with `NO_WRAP`.
- **Millennium's Lua HTTP body is transported through a JSON RPC.** Do not
  download binary files through `http.get`; use the overlay (WinINet) or a
  process that writes bytes directly.
- **One plugin folder** in `millennium\plugins`. A leftover
  `steam-shortcut-news.old-*` copy makes Steam fail to start (0.7.3 incident).
- **`install.ps1` must copy every shipped overlay file**, including
  `overlay\dxgi.dll`; it also refuses to run while Steam is open unless `-Force`.
- **Transient `ReplaceFileW EIO` (Win32 1175)** happens on this filesystem —
  retry the edit instead of assuming a real failure.
- **MSYS quirks**: no `unzip` (use `tar -tf`), `tasklist //FI` is invalid (use
  PowerShell `Get-Process`), drive-less `/tmp` is not a Windows path.
- **Test beds**: County of Fortune (`D:\Games\County of Fortune v0.1.20s\...`,
  DX11, GSE) for the D3D11 toast; DD2 (`D:\Games\Dragons Dogma 2`, DX12, RUNE)
  for the D3D12 toast — launch it through its Steam shortcut, never `DD2.exe`
  directly. `overlay/target/release/dx12_demo.exe <folder>` renders a flip-model
  D3D12 frame and is the fast check for the D3D12 path; `overlay_demo.exe` is the
  D3D11 one. Logs: `overlay.log`, `overlay-loader.log` in
  `steam_settings\load_dlls`.
- **Never commit build artifacts**: `overlay/target/`, `overlay/*.dll`,
  `build/`, `.millennium/` and `node_modules/` are gitignored on purpose.

## 9. Release process

1. Bump the version in `package.json`, `plugin.json` and the `USER_AGENT` in
   `backend/steam.lua` (all three must match).
2. Write `build/release-notes-<version>.md` (honest: what changed, what does not
   work, how to remove it).
3. Update `README.md`, `docs/ARCHITECTURE.md`, `docs/DEVELOPMENT.md`,
   `docs/ROADMAP.md`.
4. Run every suite from §5 and the manual checks you can (D3D11 toast, D3D12
   toast in DD2, `install.ps1`).
5. `git add -A && git commit`, `git tag vX.Y.Z`, `git push origin main`,
   `git push origin vX.Y.Z`.
6. Wait for CI (`gh run watch <id> --exit-status`), then
   `gh release edit vX.Y.Z --notes-file build/release-notes-X.Y.Z.md`.
7. Verify the release zip contains `overlay/shortcut_news_overlay.dll`,
   `overlay/dxgi.dll`, `overlay/notification.wav`, `backend/main.lua` and
   `.millennium/Dist/index.js`.
8. Restore any game folder you tested in (remove `dxgi.dll`, `steam_settings`
   test files, restore the original overlay DLL/config).

## 10. Style

- Code comments and docs in English; user-facing strings in EN and RU.
- Lua: 4 spaces, `local` helpers before use, `pcall` around anything that can
  throw, always answer JSON, never let a callable raise.
- TypeScript: strict mode, small pure helpers in `frontend/core/`, no `any` in
  new public types.
- Rust: no new dependencies in `overlay/loader`; keep the overlay dependency set
  small; log through `crate::log::write`, never `println!` from the DLL.
