# Architecture

The plugin has two halves. Millennium loads the Lua backend into its own Lua VM and the compiled bundle into the Steam UI, which is a CEF browser. Everything that touches the network or the filesystem happens in Lua; everything that draws happens in TypeScript.

```
Steam UI (CEF)
  index.tsx
    +-- route /shortcut-news ------> components/page.tsx      full page, tabs
    +-- placement watch -----------> components/app-card.tsx  block on the game page
    +-- plugin panel --------------> components/settings.tsx  key, language, overrides
                                            |
                    MILLENNIUM_API.callable | IPC
                                            v
Lua backend (millennium.luavm64.exe)
  main.lua             api_get, get_context, cache_clear, log_frontend,
                       read_emulator_achievements, emulator_stamp,
                       emulator_probe, emulator_write_schema,
                       overlay_status, overlay_install, overlay_remove, overlay_test
  steam.lua            endpoint whitelist, TTL cache, negative cache, http.get
  emulator_formats.lua pure INI / GSE parsers, no filesystem access
  emulators.lua        fixed store paths, newest-file choice, 10 s cache
                                            |
                                        HTTPS
                                            v
                    api.steampowered.com, store.steampowered.com
```

## Frontend modules

| Path | Responsibility |
|---|---|
| `frontend/index.tsx` | Plugin entry: registers the route and the panel, hooks window creation, runs the single placement watcher and wraps the panel. Rendering lives in `components/`. |
| `frontend/components/page.tsx` | The full page: shortcut list, selection, news and achievements tabs. |
| `frontend/components/app-card.tsx` | The block that sits on the game page, inline or floating. Owns the fetch cycle for the selected game and its empty, loading and error states. |
| `frontend/components/news-row.tsx` | One news entry with a thumbnail, date and source. |
| `frontend/components/news-list.tsx` | News list and the updates filter. |
| `frontend/components/achievements-strip.tsx` | Compact achievements panel used inside the game page block. |
| `frontend/components/achievements-view.tsx` | Full achievements tab with empty, loading and error states. |
| `frontend/components/achievements-side-panel.tsx` | Right-column achievements panel on the game page: summary, progress, featured unlock, icon rows and the "My achievements" link. Uses Steam's own CSS modules. |
| `frontend/components/unlock-toast.tsx` | The Steam-style unlock toast: reusable card, queue, slide-in host and the settings preview. |
| `frontend/components/settings.tsx` | Settings panel. |
| `frontend/core/api.ts` | Steam endpoints, payload types and `ApiResult`. The only module that touches URLs. Deduplicates in-flight requests, falls back to the legacy backend format and normalises the emulator payload (an empty source or zero entries means unknown, not 0/N). |
| `frontend/core/errors.ts` | Failure kinds, `classifyFailure`, secret redaction. Pure. |
| `frontend/core/backend.ts` | `callable` wrappers around the Lua methods, including `read_emulator_achievements` and `emulator_stamp`. |
| `frontend/core/unlocks.ts` | Pure snapshot diff (`earnedNames`, `newEarnedNames`) and the unlock event bus with duplicate suppression. |
| `frontend/core/emulator-fix.ts` | Backend probe/write wrappers for the emulator achievement repair: probe result types, schema write call. |
| `frontend/core/emulator-schema.ts` | Pure `schemaFromAchievements` mapping and the per-shortcut done/declined decisions in localStorage. |
| `frontend/core/unlock-watch.ts` | The 60 second watcher hook: stamp check, store re-read only on change, freshness and burst guards, toast emission. |
| `frontend/core/context.ts` | Cached `getContext`: SteamID64, `steamidKnown` and the Steam paths. An empty SteamID with `steamidKnown = false` is a valid "account unknown" context (a non-empty id from an older backend is its only proof); retries after a failure. |
| `frontend/core/resolve.ts` | Shortcut to AppID matching, owned games cache, achievements loader. Reads local emulator stores only when the setting is on. |
| `frontend/core/achievements-model.ts` | Merges schema, player progress, worldwide rarity and local emulator progress into one list, with Steam first. |
| `frontend/core/steam.ts` | Types and pure helpers: name normalisation, noise, scoring, text cleanup, first image, AppID parsing. |
| `frontend/core/store.ts` | localStorage: config and mappings, sanitising, subscriptions. |
| `frontend/core/use-store.ts` | React bindings for the config and mapping stores. |
| `frontend/core/library.ts` | Thin wrappers over `appStore` and `collectionStore`. `getShortcuts(): ShortcutInfo[] \| null`: `null` means the library could not be read (unknown), never an empty library. |
| `frontend/core/router.ts` | Current AppID and route subscriptions. |
| `frontend/core/steam-layout.ts` | Looks up Steam's hashed right-column/achievement CSS modules and finds the right-column anchor, with a text fallback. |
| `frontend/core/dom.ts` | Finding, marking and restoring the placeholder box, plus the pure `isPlaceholderCandidate` predicate. |
| `frontend/core/theme.ts`, `format.ts`, `navigation.ts`, `strings.ts`, `selection.ts` | Colours, formatting, opening links, UI strings, card to page selection. |
| `frontend/core/debug.ts` | Debug switch and prefixed logging. |

## Backend modules

| Path | Responsibility |
|---|---|
| `backend/main.lua` | Plugin lifecycle, the methods the frontend calls (`read_emulator_achievements`, `emulator_stamp`, `emulator_probe`, `emulator_write_schema`, `overlay_status`, `overlay_install`, `overlay_remove`, `overlay_test`, `overlay_migrate_saves`, `overlay_migrate_achievements`, `api_get`, `get_context`), SteamID lookup through `loginusers.vdf`. |
| `backend/steam.lua` | Whitelist, cache, negative cache and HTTP. The only place that builds requests. |
| `backend/emulator_formats.lua` | Pure parsers for the emulator formats: INI with BOM/CRLF/comments/quotes, GSE JSON rows, the RUNE time-only rule. No filesystem, network or Steam globals, so the file is unit tested directly. |
| `backend/emulators.lua` | Read-only access to the five fixed Windows store locations, AppID validation, newest-file choice, a 10 second per-AppID cache, and `stamp` (file times only, no parsing). Never writes. |

Allowed endpoints; everything else is refused before a request is made:

- `api.steampowered.com/ISteamNews/`
- `api.steampowered.com/ISteamUserStats/`
- `api.steampowered.com/IPlayerService/`
- `store.steampowered.com/api/storesearch/`
- `store.steampowered.com/api/appdetails` (`filters=basic`, used to verify store matches)

`api_get` returns an envelope rather than a bare body, so the frontend can tell a failure from an empty answer:

```json
{"ok":true,"status":200,"body":"...","cached":false}
{"ok":false,"status":403,"error":"forbidden","body":"...","cached":false}
```

## Local emulator stores

`read_emulator_achievements({ appid })` answers with `EmulatorProgress` as JSON. Invalid AppIDs and missing stores answer `{"source":"","entries":0,"earned":{},"sources":[]}`; the call never throws and never turns "no store" into an error. The frontend treats an empty source or `entries = 0` as unknown.

| Store | Path | Parser |
|---|---|---|
| GSE (Goldberg fork) | `%APPDATA%\GSE Saves\<appid>\achievements.json` | GSE JSON |
| Goldberg | `%APPDATA%\Goldberg SteamEmu Saves\<appid>\achievements.json` | GSE JSON |
| OnlineFix | `%PUBLIC%\Documents\OnlineFix\<appid>\Stats\Achievements.ini` | INI, `achieved` + `timestamp` |
| RUNE | `%PUBLIC%\Documents\Steam\RUNE\<appid>\achievements.ini` | INI, `Achieved` + `UnlockTime` |
| CODEX | `%PUBLIC%\Documents\Steam\CODEX\<appid>\achievements.ini` | INI, `Achieved` + `UnlockTime` |

Rules:

- `entries` counts every row in the file, locked ones included, so a store with only locked rows is a real 0 of N.
- The newest file by modification time wins; equal timestamps break in the order GSE, Goldberg, OnlineFix, RUNE, CODEX. `sources` lists every store that had data, newest first.
- Only the AppID is read from the request. The paths are built from `%APPDATA%`/`%PUBLIC%`, so no free-form path and no account name ever reaches the reader or comes back out.
- The plugin is read-only. No store file is created, changed or deleted, and `steam_api64.dll` is never touched or shipped.

## Emulator repair

Emulator stores are read for two AppIDs. The real Steam AppID is asked first; if it has no entries, the shortcut AppID is tried. GSE and Goldberg key their saves and achievements by the AppID the game process actually saw, and for a Steam shortcut that is the shortcut AppID (for example `3941135223` rather than `3204330`). The unlock watcher polls the stamp pair and diffs the merged snapshot.

GSE/Goldberg also need a schema to answer `GetAchievement`: with an empty defined-achievements list the call returns false and the game refuses to unlock anything. The schema is the array in `steam_settings\achievements.json` next to the game executable.

The panel probes this read-only: it takes the shortcut's launch path from `appDetailsStore.GetAppDetails`, checks for `steam_api64.dll`, whether it looks like GSE/Goldberg, which store folders exist for either AppID, and whether a schema file is already present. Only when the emulator has store data but no schema does the panel show the offer.

Nothing is written before an explicit confirmation that names the target file and what stays untouched. The write itself creates only `steam_settings\achievements.json` from the Steam schema already loaded for the game; an existing file is never overwritten, and the AppID, saves and binaries are not touched. Deleting the file undoes the change. The choice (done or declined) is stored per shortcut so the panel does not ask again; the settings panel can clear those decisions.

The probe, the schema write and the overlay installer are the only backend methods that touch a file outside the plugin's own storage. The installer copies the built Rust DLL, its WAV and `overlay.json` into `steam_settings\load_dlls`, and flips `enable_experimental_overlay=0` in `configs.overlay.ini` when that legacy file exists. When the emulator has no `load_dlls` hook it also copies the plugin's `overlay\dxgi.dll` next to the game exe, after proving the file is absent or is an older copy of our own proxy (the `shortcut-news-dxgi-loader` marker); a foreign `dxgi.dll` is never overwritten.

Steam's overlay cannot show these unlocks: the emulator intercepts the Steamworks calls, so Steam never hears about them. The plugin therefore ships its own in-process overlay. The panel installs it per game under `steam_settings\load_dlls` and loads it either through the emulator's `load_dlls` hook or, for RUNE, CODEX and the regular Goldberg build, through the `dxgi.dll` proxy the plugin drops next to the exe; the renderer hooks `IDXGISwapChain::Present`, draws the toast itself and watches the emulator saves. The old GSE overlay is no longer offered: installing the plugin overlay flips `enable_experimental_overlay=0` in `configs.overlay.ini` when that legacy file exists, so the two overlays cannot show duplicate notifications.

`overlay_status` reads the game's `steam_api64.dll` and `steam_api.dll` and reports `gseExperimental: true` only when the `load_dlls` string is present. The regular Goldberg build does not contain it, and RUNE keeps the genuine Valve DLL and substitutes `Steam\steamclient64.dll`, so neither can load the plugin overlay on its own. For those games the backend reports `loader: "dxgi"` (or `blocked` with `dxgi-conflict`, `not-64-bit` or `plugin-loader-missing`) and the panel offers the built-in proxy instead of sending the user to download another Goldberg build. `emulator` names `rune`, `gse`, `goldberg`, `codex` or `none`, and `exe64` gates the 64-bit-only loader.

The same answer carries the migration hints: `renderer` is `dx12` when the game folder has a `D3D12` directory, `D3D12Core.dll` or `d3d12.dll` (a hint for the panel only — the overlay detects the renderer at runtime and no longer refuses a DX12 game); `saves` lists the `remote` roots of GSE, Goldberg, RUNE and CODEX with file counts; `achievements` names the store that currently owns the progress. `overlay_migrate_saves` copies the `remote` tree into `%APPDATA%\Goldberg SteamEmu Saves\<appid>\remote` and `overlay_migrate_achievements` merges the unlocked entries into its `achievements.json`; both back up an existing target file and never change the source store. Both refuse with `emulator-not-goldberg` when RUNE or CODEX owns the game: the game ignores the Goldberg store, so the copy would silently do nothing.

## Unlock watch and toasts

`emulator_stamp({ appid })` stats the five fixed paths and answers the newest file time plus its store, with the same tie-break as the progress reader. It parses nothing, so it is cheap enough to poll once a minute.

The watcher lives in the right-column panel and runs while a shortcut page is open. It compares the stamp with the last one; only when it changes does it call `read_emulator_achievements` again. Newly earned API names are diffed against the previous snapshot; the first snapshot of a page becomes the baseline, a burst of more than five names is treated as an import and a store that was already earned is never announced. Entries with a known unlock time older than fifteen minutes are ignored.

New names are matched to the loaded achievement list and published on `frontend/core/unlocks.ts`. The bus keeps one announcement per shortcut + API name per session, catches a listener that throws, and feeds the toast host.

The toast host is a separate React root appended to the library document, so it survives page changes and sits above the page. It queues bursts, shows one toast at a time for five seconds, slides in from the right and opens the achievements tab on click. The card is drawn by the plugin rather than Valve's notification API to keep the desktop look predictable and to avoid patching Steam's toast renderer.

The bundled in-process overlay is separate from the client-window toast. It is a Rust DLL installed per game under `steam_settings\load_dlls`; it hooks `IDXGISwapChain::Present`, watches the same GSE saves for the shortcut AppID, the real AppID and any extra IDs, primes a baseline on start and queues up to three Steam-style toasts. `overlay_test` increments `testSeq` in `overlay.json`; the renderer shows a test toast only when the sequence rises, so repeated tests work and a stale value never replays on the next launch. The Test button therefore asks for a fresh notification and the panel says it appears while the game is running. The DLL also compares `exe` from `overlay.json` with the host process and stops on a mismatch, so a shared `load_dlls` folder or a launcher in the same directory cannot hook the wrong process.

`Present` is detoured as a *function*, not by rewriting the swap chain's vtable: several games (and the anti-tamper wrappers around them) treat a patched vtable as tampering. Two swap chain classes are hooked from throwaway swap chains created at start-up — the legacy bit-blt one and the flip-model one every D3D12 and modern D3D11 title presents through — so the hook is in place before the game creates its own. Rewriting a prologue suspends the other threads for the duration (`ThreadFreeze`).

A D3D12 game also needs its command queue. The overlay cannot create one (a second queue on the game's device is legal but a second *device* is not, and `Present` must be reached through the game's own queue), so `ID3D12CommandQueue::ExecuteCommandLists` is detoured on a throwaway queue — the vtable is shared — and the first direct queue that belongs to the back buffer's device is remembered. `dx12.rs` then renders the toast bitmap (painted by Direct2D into a WIC bitmap in `toast_image.rs`) into a texture, and submits **one** command list per frame to that queue: upload, barrier the back buffer to `RENDER_TARGET`, draw a full-screen triangle that samples the toast, barrier back to `PRESENT`. One list per frame matters: resetting a command allocator whose list is still on the GPU removes the device. The frame is skipped while the previous one is still executing, so the game's present thread is never blocked. Proxy swap chains that only answer the base interface (Dragon's Dogma 2) are driven through raw vtable calls, and the current back buffer comes from `IDXGISwapChain3::GetCurrentBackBufferIndex` when it is available, falling back to `last present count % buffer count`. A game that applies graphics settings may replace its device while the swap chain wrapper survives, so every frame checks that the back buffer still belongs to the backend's device and rebuilds when it does not.

Toast art is not part of the emulator schema. With the Steam schema loaded, the panel calls `overlay_icons`, which writes `load_dlls\icons.json` with the Steam CDN URLs; at startup the overlay downloads the missing images (WinINet, signature and host checks) into `load_dlls\icons\<apiname>.<ext>`, and `state::icon_for` falls back to that cache when the schema has no usable icon.

## Caches

Backend, keyed by host plus path with the API key stripped:

| Data | TTL |
|---|---|
| News (`ISteamNews`) | 10 minutes |
| Achievement schema (`GetSchemaForGame`) | 24 hours |
| Worldwide rarity (`GetGlobalAchievementPercentagesForApp`) | 24 hours |
| Player progress (`GetPlayerAchievements`) | 5 minutes |
| Owned games (`GetOwnedGames`) | 1 hour |
| Store search (`api/storesearch`) | 24 hours |
| App details (`api/appdetails`) | 24 hours |
| Emulator stores (one answer per AppID) | 10 seconds |

Failures are cached too, so a broken key or a rate limit does not turn into a request storm: 401/403 and 429 for 60 seconds, 5xx and network errors for 30 seconds. The HTTP cache is capped at 256 entries and evicts the oldest. A 15 second timeout applies to every request, and `cache_clear` empties the HTTP cache and the emulator cache together.

Frontend: in-flight requests are deduplicated by URL with a 20 second timeout. The owned-games list is cached for 1 hour, keyed by `apiKey + steamid64`, and `invalidateOwnedGames()` drops it after the key changes or the user asks for a test. A generation counter makes sure an answer that was in flight when the cache was cleared still reaches its caller but cannot repopulate the stale cache.

## Error model

`ApiFailure` carries a `kind`, the HTTP `status` and a short, redacted `message`. The UI never guesses from the status code alone:

| Kind | Typical cause | What the UI does |
|---|---|---|
| `auth` | Rejected or missing API key | Points at the settings panel |
| `privacy` | Private profile or private game details | Says the profile is private |
| `rate` | 429 | Suggests trying again later |
| `server` | 5xx | Says Steam is unavailable |
| `network` | Status 0, no answer | Says the request did not reach Steam |
| `http` | Anything else, including a broad 403 | Generic refusal, ownership decides the wording |
| `parse` | Answer was not the expected JSON | Offers a retry |
| `no-context` | SteamID64 was not found | Points at the Steam installation |
| `invalid-url` | The plugin asked the proxy for an address it refuses | Says the link is invalid; no request reached Steam |
| `internal` | The plugin backend failed before Steam answered | Says something inside the plugin failed |
| `not-allowed` | The backend whitelist blocked the request | Says the request is not allowed |

403 is deliberately broad: it can mean a rejected key, private game details or a game that is not in the library. The caller combines it with the owned-games result instead of inventing a reason.

The last three kinds describe the local proxy (an address outside the whitelist, a backend error before the request, a refused address), not an answer from Steam. The proxy's reason word never becomes user text; the message comes from Steam's body only.

## Data flow

1. The router reports a page change; `core/router.ts` turns the path into an AppID.
2. `resolve.ts` maps the shortcut to a Steam AppID: manual override, exact name among owned games, then store search with scoring. Manual, owned and verified mappings always win. A fresh store guess is verified against `appdetails` (name and type) before it is trusted, marked `verified` and persisted; a legacy unverified store guess is re-resolved once and the old entry is kept if that retry fails.
3. `api.ts` asks the backend for `GetNewsForApp`, the achievement schema, player progress, worldwide rarity and local emulator progress (only when the setting is on).
4. The backend serves from cache or fetches, and returns the envelope.
5. `achievements-model.ts` merges the payloads; components render. The page and the game page block share the same leaves, so they always look the same.

## Achievements progress matrix

`buildAchievements(schema, player, global, emulator?)` returns `{ achievements, progressSource }`. The bar is only drawn when `progressSource` is set.

| Steam player | owned | emulator | Result |
|---|---|---|---|
| success = true | any | any | `source = steam`; X/N is real and 0 is allowed |
| unavailable | false | entries > 0 | `source = emulator`; badge "local, not Steam" |
| unavailable | false | none | no bar; list plus worldwide rarity; "not in library" |
| unavailable | true | entries > 0 | `source = emulator`; Steam progress unavailable |
| unavailable | true or null | none | no bar; explain auth, privacy or unknown |
| no key | any | any | key prompt; no list |

`owned === null` means unknown and is never collapsed to `false`. If `owned === false`, `GetPlayerAchievements` is not called at all.

## Where the plugin hooks into Steam

| Hook | Purpose | Fallback |
|---|---|---|
| `MainWindowBrowserManager.m_lastLocation` plus `finished-request` | Know which game page is open | None, the card stays hidden |
| `Millennium.AddWindowCreateHook` | Reach the library document, `SP Desktop*` | Main document after 5 seconds |
| `routerHook.addRoute` | The `/shortcut-news` page | Nothing, the panel still opens |
| `definePlugin` | The plugin panel in Millennium | None |
| `SP_REACTDOM.createRoot` | Mount the block into the library document | Floating card if the placeholder is missing |

Millennium's global components did not render inside the library window on the tested client, which is why the block is mounted by hand the same way steam-easygrid mounts its buttons.

## Placement strategy

Steam's class names are hashes and change between releases, so the block is not attached to a class. It looks for the dashed "some information is missing" box that Steam draws on a shortcut page, which is a layout property rather than a name.

Candidates are scored by a pure predicate, `isPlaceholderCandidate(metrics)`: a dashed border, at least 240 by 60 pixels, actually displayed, not fixed and with less than 600 characters of its own text; the largest match wins. The box is borrowed, not rebuilt: it gets a `data-shortcut-news-host` attribute and the document gets one shared `<style>` element that clears its border and padding and hides its children with CSS. Nothing is written inline on Steam's nodes and nothing is removed, so Steam's React tree stays intact and removing the attribute gives the box back exactly as it was. The plugin's own mount point inside the box carries `data-shortcut-news-card`.

The achievements panel is mounted separately into the game page's right column, above Notes and Screenshots. It finds the column through Steam's `RightColumnSection` CSS module, inserts a root before the first section, and reuses `AppDetailsSection`, `SectionHeader`, `RightColumnSection` and the achievement classes for native spacing and typography. If the right column or its classes are missing, the panel is not mounted and the compact strip inside the news block remains as a fallback.

One timer for the whole client re-checks every two seconds, moves to a new library document when Steam replaces it, and re-inserts the block if Steam re-rendered the page. After three consecutive misses without a placeholder the plugin falls back to a floating card; when a placeholder appears again the card goes back inline. The React root is created and rendered before the box is marked, so a failed mount leaves Steam's box untouched, and a `beforeunload`/`pagehide` guard stops the timer and restores the box when the webview reloads without a dismount.

## Storage

localStorage keys:

| Key | Contents |
|---|---|
| `steam-shortcut-news.config` | API key, language, matching toggle, hidden achievements, emulator toggle, unlock toasts toggle |
| `steam-shortcut-news.mapping` | Shortcut AppID to Steam AppID, with source, confirmation and `verified` |
| `steam-shortcut-news.open-appid` | Card/side panel to page shortcut selection |
| `steam-shortcut-news.open-tab` | Card/side panel to page tab selection |
| `steam-shortcut-news.card-collapsed` | Floating card state |
| `steam-shortcut-news.debug` | `1` turns on debug logging |
| `steam-shortcut-news.emulator-fixes` | Per-shortcut decision for the achievement schema offer: `done` or `declined` |

Both stores are sanitised on read: unknown fields are dropped, wrong types fall back to the defaults and mapping entries without a usable AppID are discarded. Old mappings written by 0.1.0 stay valid and read as unverified.

The API key lives in the Steam client's localStorage, the same place steam-easygrid keeps its SteamGridDB key, and is only sent to `api.steampowered.com` through the plugin's own backend. Cache keys and error strings are redacted before they reach a log line.
