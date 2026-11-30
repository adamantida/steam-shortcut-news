# Roadmap

## Done

### 0.1.0

- Lua backend that proxies the Steam Web API with a whitelist and a TTL cache.
- Name to AppID matching: manual override, owned games, store search with scoring.
- News page (`/shortcut-news`) with News and Updates tabs.
- News block inside the game page of a shortcut, replacing the "some information is missing" box.
- Achievements from the Steam Web API: list, rarity, unlock state, hidden entries, progress bar.

### 0.2.0

- Typed API failures (`auth`, `privacy`, `rate`, `server`, `network`, `http`, `parse`, `no-context`) instead of silent empty lists, plus a negative cache so a broken key cannot cause a request storm. The HTTP cache is capped at 256 entries, every request has a 15 second timeout and the API key is redacted from cache keys, log lines and error strings.
- Store guesses are verified against the store's `appdetails` (name and type) before they are trusted; a DLC or a soundtrack is no longer accepted as the game, and old mappings stay readable as unverified.
- An honest achievements model: Steam progress is used only when Steam actually answered, a matching local emulator store can supply it, and otherwise the list and the worldwide rarity are shown without a bar. A missing key, a private profile and an empty list are separate states.
- Placement: one watcher for the client, a pure candidate predicate based on layout metrics rather than Steam's hashed class names, a borrowed, CSS-marked host that is given back to Steam on dismount, and a floating card after three misses without a placeholder.
- Settings: language, save-and-test for the API key, cache reset and reset actions. The full page adds a shortcut rescan and per-game AppID overrides. Config and mappings are sanitised on read and subscribe the UI to changes.
- Tests and CI: `tests/core.test.mjs` for the pure frontend core under Node 24, `tests/lua/run.lua` for backend syntax and whitelist rules under LuaJIT, and a workflow that runs both, type checks and builds the package.

### 0.3.0: achievements from local emulator stores

Steam keeps achievements per AppID on its own servers and a non-Steam shortcut has none, so the plugin reads them from the files a Steam API emulator writes while the game runs. This is the same approach Hydra Launcher and Achievement Watcher use: nothing is pushed into Steam and nothing is written back.

The emulator sits next to the game as `steam_api64.dll` and records every `SetAchievement` call. The plugin reads that record and shows it in the Steam UI.

Stores read, in priority order for equal timestamps:

| Store | Path | Format |
|---|---|---|
| GSE (Goldberg fork) | `%APPDATA%\GSE Saves\<appid>\achievements.json` | `{"<apiname>": {"earned": true, "earned_time": 1700000000}}` |
| Goldberg | `%APPDATA%\Goldberg SteamEmu Saves\<appid>\achievements.json` | same |
| OnlineFix | `%PUBLIC%\Documents\OnlineFix\<appid>\Stats\Achievements.ini` | ini section per achievement, `achieved` + `timestamp` |
| RUNE | `%PUBLIC%\Documents\Steam\RUNE\<appid>\achievements.ini` | ini section per achievement, `Achieved` + `UnlockTime` |
| CODEX | `%PUBLIC%\Documents\Steam\CODEX\<appid>\achievements.ini` | ini section per achievement, `Achieved` + `UnlockTime` |

Implementation:

- `backend/emulator_formats.lua` holds the pure parsers: INI with a BOM/CRLF/comments/quoted values, GSE JSON rows, and the RUNE trick where `UnlockTime > 0` means earned even without `Achieved`. Locked rows are counted as entries, so a store with only locked rows is a real 0 of N.
- `backend/emulators.lua` builds the five fixed Windows paths from `%APPDATA%`/`%PUBLIC%`, checks the AppID is a positive decimal number, reads only, picks the newest file by modification time (priority order breaks ties), caches one answer per AppID for 10 seconds and only returns the first source as `source`, with every store that had data in `sources`.
- `read_emulator_achievements({ appid })` returns `EmulatorProgress` as JSON and never throws: invalid AppIDs and missing stores answer `{"source":"","entries":0,"earned":{},"sources":[]}`. `cache_clear` empties the emulator cache together with the HTTP cache.
- The frontend calls it only when the "Read local emulator stores" setting is on, normalises the payload (empty source or `entries = 0` means unknown, not 0/N) and passes it to `buildAchievements`. Steam progress always wins; the local store is used only when the store has at least one of this game's achievement API names.
- The UI marks that progress with a "Local — GSE, not Steam" badge, says it is read-only and lists the other stores that had data. The progress bar appears only when a source exists.

Limits, stated in the UI and the readme:

- Works only when the copy actually uses an emulator. Retail, GOG and Epic builds of the same game do not write these files, so a GOG build gets no personal progress even if the game is in the Steam library.
- The shortcut's AppID has to match the store copy; the plugin does not guess from file names.
- The plugin never writes into Steam's database and never ships or replaces `steam_api64.dll`. Deploying an emulator is the user's business, and it is also where anti-cheat and antivirus problems come from.

Tests: `tests/lua/emulator_formats_test.lua` with `tests/lua/fixtures/*.ini` covers BOM/CRLF, comments, quoted values, metadata sections, locked entries, the RUNE time-only row, the OnlineFix keys, invalid AppIDs and the empty-result shape; `tests/core.test.mjs` covers the merge matrix (Steam wins, matching store with locked rows is an honest 0/N, a store for another game is not progress, `entries = 0` is unknown).

### 0.3.1: achievements in the right column

- The game page now shows Steam's own right-column achievements section instead of only the strip in the news block: summary with unlock percentage and rare count, a progress bar when a real source exists, a featured unlock, unlocked and locked icon rows, and a "My achievements" link.
- The panel uses Steam's `AppDetailsSection`/`RightColumnSection` and achievement CSS modules, so spacing, typography and icon treatment match the client; if Steam changes the class hashes the layout falls back to a plain panel and the compact news-block strip remains as a fallback.
- The full page opens directly on the Achievements tab when the panel's link is used.

### 0.3.2: the panel actually appears

- The right column is now found on the live client: the section class is matched against every visible right-column section, with weaker geometry, heading-text and tallest-container fallbacks when Steam changes the class hashes or renders the column late.
- The panel is retried on every placement tick and only logs a warning after twenty failed attempts, so a late-rendered column no longer reports a false failure.
- Layout now mirrors the native section: Steam's highlight box around the progress summary, 48px icon cells in a grid with the native "+N" overflow tile, featured unlocks with the icon/text row, and the "My achievements" link inside the section body.
- List-only games (a Steam match without personal progress) show the achievement grid without claiming a "Locked achievements" count the plugin cannot know.
- Panel labels follow the real Steam client language: the client language API is asynchronous, so the panel now resolves it instead of always falling back to English.

### 0.4.0: live unlock toast

- The backend exposes `emulator_stamp({ appid })`: the newest file time across the five stores plus the store that owns it, without parsing a single file. `emulators.stamp` keeps the same newest-file and priority tie-break as the progress reader.
- While a shortcut page is open, the panel's watcher polls that stamp once a minute and re-reads the store only when the time changes. Newly earned names are diffed against the previous snapshot, a burst larger than five is treated as an import rather than a session, and unlocks older than fifteen minutes are ignored.
- New unlocks go through a small event bus (`frontend/core/unlocks.ts`) that drops duplicates and survives a broken listener. The toast host lives in the library document, queues bursts, slides in from the right, auto-dismisses after five seconds and opens the achievements tab when clicked.
- The toast mirrors the native desktop popup: dark radial gradient, 48px icon, uppercase "achievement unlocked" caption, achievement name and game plus the local store it came from. It is labelled as local, never as Steam.
- A new setting, "Achievement toasts", defaults to on and can be turned off; the settings panel also has a "Show test toast" preview that does not need a real unlock.
- Limits: the watcher runs while the shortcut page is open, reads emulator files only, and the toast shows in the Steam client window rather than the in-game overlay.

### 0.5.0: emulator achievement repair, with consent

- The panel now reads emulator stores under both the real Steam AppID and the shortcut AppID. GSE and Goldberg key their files by the AppID the game process saw, which for a Steam shortcut is the shortcut AppID; progress that used to stay invisible now appears, and the unlock watcher polls both.
- A read-only backend probe explains the game folder: the executable, `steam_api64.dll`, whether it looks like GSE/Goldberg, which store folders exist for either AppID, and whether `steam_settings\achievements.json` is present.
- When the emulator has saves but no achievement schema, the achievements panel says so in plain words and offers a fix. Nothing is written until the user confirms, after reading what will change.
- The fix writes only `steam_settings\achievements.json`, built from the Steam schema already loaded for the panel (names, display names, descriptions, hidden flag). It never overwrites an existing file, never changes the AppID, saves or game binaries, and deleting the file undoes it.
- Decisions are stored per shortcut (done or declined), so the panel does not nag; the settings panel has a Reset emulator fixes action.
- Limit: it repairs the missing achievement list for GSE/Goldberg. A game that ignores `steam_settings` or uses another emulator still needs its own setup.

### 0.5.1: in-game achievement notifications

- Steam's overlay never sees emulator unlocks, so the panel now offers the emulator's own experimental overlay instead. The offer appears once local emulator progress is visible and the overlay is off.
- The backend probes `steam_settings\configs.overlay.ini`, and after an explicit confirmation flips only `[overlay::general] enable_experimental_overlay=1`. Every other line is preserved and the original file is backed up once.
- The confirmation says plainly that the overlay is experimental, may conflict with the Steam overlay and needs a game restart; setting the value back to 0 disables it.
- Limit: this is GSE/Goldberg's overlay, not Steam's. A game played with another emulator or with no emulator keeps only the client-window toast.

### 0.6.0: honest data, translations and release hygiene

- Honest states: `getShortcuts()` tells an unreadable library (`null`) apart from an empty one; a SteamID the backend cannot prove is no longer treated as the signed-in account, so ownership and personal progress stay unknown; store guesses are persisted only after `appdetails` confirmed them and old unverified guesses are re-resolved; an account switch or a cache reset can no longer repopulate stale data.
- Failure kinds `invalid-url`, `internal` and `not-allowed` describe the local proxy, and user text comes from Steam's body only.
- One EN/RU dictionary drives every user-facing surface, following the Steam client language, with localized dates and plurals.
- Release and tests: the archive contains a `steam-shortcut-news/` folder with LICENSE and README, the installer stages the new copy and rolls back on failure, CI guards the version/tag consistency, the old contracts doc is historical, and the TypeScript core loads under a plain Node test runner.

### 0.7.0: in-process achievement overlay

- The old GSE overlay offer and the `emulator_overlay` endpoint are gone. The plugin now ships `overlay/shortcut_news_overlay.dll`, a Rust in-process renderer loaded through GSE's experimental `steam_settings\load_dlls`.
- It hooks `IDXGISwapChain::Present`, renders a compact Steam-style toast (icon, name, description, game) into a BGRA texture and blits it with a D3D11 shader, so 10-bit/HDR swapchains work; DirectWrite keeps Cyrillic readable.
- It watches GSE saves for the shortcut, real and extra AppIDs, primes a baseline, suppresses imports and old unlocks, dedupes, queues up to three toasts and plays a bundled WAV.
- The achievements panel installs, removes and tests the overlay per game; `overlay_status` reports whether the installed GSE build has the `load_dlls` hook.
- Broken Steam CDN icons are fixed by rewriting legacy `steamcdn-a...` URLs to `shared.fastly...` and https.
- Limit: the renderer targets D3D11 swapchains; DX12/Vulkan games fall back to the client-window toast for now.

### 0.7.1: repeatable overlay test

- The achievements panel's Test button now bumps `testSeq` in `overlay.json`. The renderer shows a test toast only on a rising value, so the action can be repeated and a stale test flag never replays on the next game launch.
- The test toast takes its icon from the game's achievement schema when one is available instead of drawing an empty square.
- The overlay honours `sound: false` in its config, and the old GSE-overlay paragraph in the architecture docs is replaced with the current install/test flow.

### 0.7.2: actionable GSE loader notice

- Installing over a regular Goldberg build no longer prints the "experimental build required" warning twice: the install result is shown once by the persistent loader notice.
- That notice explains the missing `load_dlls` hook, links the official Goldberg page, gives the exact `experimental\steam_api64.dll` swap path and adds a **Check again** action that re-reads the DLL without reopening the page.
- While the loader is missing the panel hides Enable/Test and keeps Remove for an installed-but-unloadable overlay; the docs explain why the regular build cannot load an external DLL.
- The panel and docs state that the in-process renderer is D3D11-only, so DX12/Vulkan games keep the Steam-client toast.

### 0.7.3: DX12 safety and emulator migration

- The overlay probes `d3d12.dll`/`D3D12Core.dll` for up to 15 s before touching D3D. A DX12 game gets no D3D11 device and no Present hook, which removes the DD2 stack overflow where REFramework hooked the same Present vtable. The Present hook also has a thread-local re-entrancy guard and deactivates when the swapchain is not D3D11.
- `overlay_status` reports `renderer`, `saves` and `achievements`; the panel explains that a DX12 game stays on the Steam-client toast instead of offering a hook that cannot draw.
- **Copy saves** moves a RUNE/CODEX/GSE `remote` tree into `%APPDATA%\Goldberg SteamEmu Saves\<appid>\remote`, with a backup of every overwritten file and no change to the source.
- **Migrate achievements** merges the old RUNE/CODEX/GSE unlocks into Goldberg's `achievements.json`. DD2's achievement API names are numeric (`"1"`, `"2"`, ...), so the RUNE INI keys map directly.
- The overlay watcher reads both `GSE Saves` and `Goldberg SteamEmu Saves` and picks the newest `achievements.json`, so gbe_fork and the original Goldberg both work.
- The docs record why gbe_fork is not used for the overlay: no `load_dlls` in its regular build and saves in `%APPDATA%\GSE Saves`.

### 0.7.4: a loader for emulators without `load_dlls`

- RUNE keeps the genuine Valve `steam_api64.dll` (1065 exports, no `load_dlls`) and substitutes `Steam\steamclient64.dll`; CODEX and the regular Goldberg build have no hook either. The plugin now ships `overlay/dxgi.dll`, a dependency-free proxy that forwards every system dxgi export and loads `shortcut_news_overlay.dll` from `steam_settings\load_dlls`.
- `overlay_status` reports `emulator`, `emulatorAppId`, `emulatorUser`, `exe64`, `loader`, `loaderReason`, `loaderPath`, `loaderInstalled` and `loaderConflict`; the panel installs the proxy only for 64-bit games and refuses to overwrite a foreign `dxgi.dll`.
- The overlay reads `exe` from `overlay.json` and stops in the wrong process, and it checks the game folder for D3D12 markers before the 15 s probe, so a DX12 game never waits for the hook decision.
- The save/achievement migration cards are only offered when the running emulator is Goldberg or GSE; copying RUNE saves into the Goldberg store cannot work, which the DD2 test confirmed.
- Fixed: `overlay_migrate_saves` and `overlay_migrate_achievements` were defined but missing from the backend's exported table, so the panel buttons could not reach them.

### 0.7.5: achievement art in the toast

- The toast used to draw a gray placeholder whenever the emulator schema had no `icon`. The panel now writes `steam_settings\load_dlls\icons.json` with the Steam CDN URLs (https and Steam hosts only), and the overlay downloads the missing images through WinINet into `load_dlls\icons\<apiname>.<ext>` at startup — binary-safe, with a signature check, a 1 MB cap and 8 s timeouts.
- `state::icon_for` tries the schema first and then the cache, so a clean game launch draws the real achievement art; the Test toast falls back to the first cached icon.
- `overlay_status` reports `icons` (manifest present, cached file count, folder) and the panel shows the count.
- Without an API key or offline the toast keeps the gray placeholder; `overlay.log` records `icons: manifest=N cached=N downloaded=N failed=N`.

### 0.7.6: toast layout and live icon refresh

- Toast text used `DWRITE_WORD_WRAPPING_NO_WRAP` plus a character cut, so long Cyrillic names drew outside the card. The toast is now 340×108 and every text block is a DirectWrite layout with wrapping, character trimming and an ellipsis inside an axis-aligned clip: title one line, description two, game name one.
- The overlay re-checks `load_dlls\icons.json` every ~5 s while the game runs and re-runs the download when it changes, so a panel sync during play is picked up without a restart; a toast without an icon also kicks a refresh for the next one.
- The icon downloader gained a single-flight guard so the watcher and the startup pass cannot run it twice at the same time.

### 0.8.0: in-game toasts in D3D12 games

- `Present` is now hooked as a *function* (`retour`) for both swap chain classes instead of by rewriting the swap chain vtable. Rewriting the vtable is what Dragon's Dogma 2 treated as tampering, and a function detour also lets a flip-model title be reached without touching its own swap chain creation.
- A D3D12 game's command queue is learned from an `ExecuteCommandLists` detour on a throwaway queue, and the overlay draws with a small D3D12 pipeline of its own — a Direct2D bitmap uploaded as a texture, one command list per frame submitted to the game's own queue right before the flip. No second device, no second queue, no blocking fence wait.
- Fixed the reason the earlier D3D12 backend never showed anything: `IASetPrimitiveTopology` was missing, so the draw rasterised nothing while clears and uploads looked healthy. The demo binary and Dragon's Dogma 2 now show the toast.
- The back buffer is found through `IDXGISwapChain3::GetCurrentBackBufferIndex`, with `last present count % buffer count` as the fallback for proxy swap chains that only answer the base interface.
- One submission per frame, released barrier references, and a per-frame device ownership check: applying graphics settings (which can replace the device behind an unchanged swap chain) rebuilds the backend instead of drawing into a dead one, and a failed rebuild is retried after 10 s.
- The panel no longer refuses DX12 games: they get the normal install UI, and the "D3D11 only" note now mentions Vulkan only. `dx12_demo.exe` renders its own frame, so the D3D12 path can be verified without a game.

## Next

### Vulkan games (0.9.0)

An implicit Vulkan layer registered under `HKEY_CURRENT_USER\SOFTWARE\Khronos\Vulkan\ImplicitLayers`, gated on `<exe_dir>\steam_settings\load_dlls\overlay.json` so it only loads into games the panel set up, negotiating through `vkNegotiateLoaderLayerInterfaceVersion` and drawing the same toast bitmap that `toast_image.rs` already produces. `vkNegotiateLoaderLayerInterfaceVersion` v2 is the entry point to implement; the loader skips implicit layers for elevated processes, which has to be documented.

### Store media

Screenshots and trailers from the store page, shown under the news block. Deferred; the news previews cover the visual part for now.

### Smaller items

- Unread marker for news that appeared since the last visit.
- A shelf on the Home page with the latest news across every shortcut.
- Cover the case where the store search picks the wrong game: the block already allows a manual AppID, it deserves a nicer confirmation prompt.
- Fake-document tests for the DOM placement helpers (finding, marking, restoring the placeholder).
