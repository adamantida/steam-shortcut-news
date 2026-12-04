# Roadmap

Releases are GitHub tags (`vX.Y.Z`). This page is the honest history: what each
release changed and why, followed by what is next. The full notes for each
release live in `docs/releases/<version>.md` and are the text the GitHub
release publishes.

## Current: 0.9.34

0.9.34 fixes every real toast showing the gray placeholder while the test toast
had its icon. The 0.9.28 refactor made `cached_icon` pass `cache_dir()` (already
`<load_dlls>\icons`) into `cached_icon_in`, which appends `icons` again, so the
lookup went to `icons/icons/<name>.jpg`; the test toast uses
`first_cached_icon()` and the prefetch uses `cached_icon_in(module_dir, ...)`,
so the cache was full and only the real lookup was wrong. The wrapper now passes
the module directory; a new test creates `<module>\icons\ACH_1.jpg` and asserts
the lookup. Rust 69/0, Node 319/319, Lua 453/0.

## Previous: 0.9.33

0.9.33 fixes the first in-game toast missing its achievement icon. The toast
resolved the icon once at creation; the first unlock can beat the schema/icon
cache (especially when the game schema has no icons), so the toast was pushed
without art and never updated, while the later test toast had it. The toast now
keeps the API name and `active_toasts` retries `icon_for` every frame; the logs
show `watch: toast <name> icon=<path|none>`. The images themselves are valid
(verified); it was the resolution moment. Rust 68/0, Node 319/319, Lua 453/0.

## Previous: 0.9.32

0.9.32 stops the first unlock from being swallowed. GSE creates
`achievements.json` with the first unlock; both watchers treated the first
successful read as history, so the first achievement became the baseline and
only the second toasted. The overlay and the client watcher now keep recent
entries (inside the 10/15-minute freshness window) and a store that appeared
during the session fresh, so the first unlock goes through the normal diff;
older entries still become the baseline. Rust 68/0, Node 319/319, Lua 453/0.

## Previous: 0.9.31

0.9.31 fixes the cross-game icon mix 0.9.30 could produce. The page and side
panel now track which game the loaded achievement view belongs to and sync only
when it matches the current mapping; `overlay_store_icons` rejects a payload
whose `steamAppId` differs from the manifest's `appid`; the status counts only
the manifest's names; and a new manifest prunes cached images it does not list.
The service card can no longer show "43 of 30", and the previous game's art is
removed on the next sync.

## Previous: 0.9.30

0.9.30 removes the `icons_prefetch.exe` helper and the console window it
spawned. The Steam page and the side panel now fetch the manifest's missing
icons through the CEF cache (`fetch`, with a canvas fallback) and send the bytes
to `overlay_store_icons`; the backend validates the name, magic bytes and 1 MB
cap and writes `load_dlls\icons\` atomically. `overlay_status.icons.missing`
tells the page which names to fetch, and the panel shows "N of M". The rest of
0.9.28 stays: the manifest seeded at install, the signature re-sync, the atomic
manifest, schema-relative icons, and the overlay's retry/panic guard.

## Previous: 0.9.29

0.9.29 fixes the 0.9.28 prefetch helper: the command given to `io.popen` was
quoted for a POSIX shell, so cmd.exe rejected it ("The filename, directory name,
or volume label syntax is incorrect") and the helper never ran from the plugin.
The whole command is now wrapped in the extra quote pair cmd.exe needs, and the
helper's answer is logged. The rest of 0.9.28 (manifest at install, signature
re-sync, helper download, overlay retry) is unchanged.

## Previous: 0.9.28

0.9.28 makes the toast icons exist before the game starts. `overlay_install`
seeds `icons.json` from the emulator's own schema (hash → Steam CDN) and writes
it atomically; the panel re-syncs when the achievement list signature changes
(side panel and full page), and a new `overlay/icons_prefetch.exe` helper
downloads the art from the Steam process (`overlay_prefetch_icons`) instead of
the game process. The overlay keeps its prefetch as a fallback and retries
missing icons once a minute; a panic no longer leaves the in-flight flag stuck.
Relative schema icons resolve from the schema's own folder, and the service
section shows "cached N of M".

The change was driven by Chef RPG: the game process failed all 30 downloads
(`failed=30` in `overlay.log`) while the same URLs returned 200; the standalone
helper downloaded 30/30.

## Previous: 0.9.27

0.9.27 fixes "Не удалось найти аккаунт Steam" for a valid Web API key. Newer
Steam clients can write a valid `loginusers.vdf` without the `MostRecent "1"`
marker; the plugin required it, so ownership, progress and the key test were
disabled. The lookup now falls back to the only account, then the newest
`timestamp`, then `AutoLogin "1"`; a stray `MostRecent` outside an account block
is ignored.

## Previous: 0.9.26

0.9.26 points the overlay at the emulator's own schema. `overlay_install` now
writes `schemaPath` into `overlay.json` — the emulator's
`steam_settings\achievements.json`, which for a Unity repack lives under
`<Game>_Data\Plugins\x86_64` — and the overlay reads it before its old
loader-parent fallback. After SteamAutoCrack the schema was next to the GSE DLL,
not next to the loader, so the toast showed the raw API name even though the
file existed. The `icons.json` fallback from 0.9.25 remains the second source.

## Previous: 0.9.25

0.9.25 fixes the in-game toast after a SteamAutoCrack/GSE install: such a setup
does not always write `steam_settings\achievements.json`, so the overlay had no
title and showed the raw API name. The panel's `icons.json` now carries
`displayName`/`description` for every achievement, and the overlay falls back to
it when the emulator schema is missing.

The same change stops the notification sound from playing twice: the client
toast in the Steam window skips it when the in-game overlay is installed, because
the overlay already plays the same file. The toast itself still appears in the
Steam window.

## Previous: 0.9.24

0.9.24 fixes the advice a RUNE/CODEX game gets when its store is empty. RUNE
declares its achievement list in `[SteamAchievements] Count`; a zero count means
it found no list for the game and will never record one. The probe now reports
that `declaredCount`, and the right-column panel shows a visible note with a
SteamAutoCrack button instead of the old "wait for the first unlock" line. A
non-zero count keeps the old line.

The same change fixes a latent `ini_get` bug: it returned `string.gsub`'s second
value (the substitution count), so a caller that passed its answer to `tonumber`
got the count as a numeric base and raised. The sibling-DLL scan is now limited
to engine bin folders: at a game root the parent is the library, so another
game's `steam_api64.dll` + `steam_settings` could be adopted (Probably Stolen
was reading Dragon's Dogma 2's folder).

## Previous: 0.9.23

0.9.23 reads the emulator's own `steam_settings\achievements.json` when Steam
has no schema: the panel shows the full list (names, descriptions, icons mapped
onto the CDN by hash) with no API key, offline, or for a delisted game, and
marks it "Local schema" so it never looks like Steam data. Progress still comes
from the store; the list-only badge stays until a store proves it.

The same change fixes the nested GSE layout a Unity repack uses
(`<Game>_Data\Plugins\x86_64`): the emulator identity now resolves the DLL's
folder, so the schema repair, the local schema reader and `data_restore` use
`GSE Saves` instead of guessing `Goldberg SteamEmu Saves`, and the install
disables GSE's experimental overlay in the DLL's `configs.overlay.ini`. The
restore target follows `steam_appid.txt`, so a game that passes the real AppID
gets its store there. The overlay still installs through `dxgi.dll` for nested
emulators; `load_dlls` stays next to the exe because the loader reads its own
folder.

## Previous: 0.9.22

0.9.22 fixes the rare-achievement motion after 0.9.21. The ray band now starts
outside the icon (63–96 % of a `-16px` wrapper instead of 54–72 % of a `-14px`
one), so the rays are visible; the rare row keeps `overflow: visible` and clips
only its shimmer child, so the aura and rays are no longer cut off; the hover
shimmer loops while hovered instead of running once for 900 ms; the page's rare
rows get the rays too, and the compact panel's featured icon keeps the aura/rays
even when the newest unlock is common. The project skill
`.dsh/skills/svg-css-parity` records the parity checklist that would have caught
this. No backend, Lua or Rust change.

## Previous: 0.9.21

0.9.21 redesigns both achievement surfaces after the approved SVG mockups. The
game-page right column returns to Steam's compact scheme — summary, one featured
unlock with its date, earned and locked icon rows with `+N`, "Мои достижения" —
and the overlay, schema-fix and migration offers move into a collapsed
"Служебное" disclosure. The plugin page gets a searchable sidebar, a hero header
with the game's Steam art, cover, stats and a progress ring, segmented sticky
tabs and one content panel. Rare achievements get a gold aura, animated border,
pulsing badge and hover shimmer; `prefers-reduced-motion` keeps a static gold
outline. The shared compact-panel model lives in
`frontend/core/achievement-panel.ts`; the backend, Lua and the Rust overlay are
unchanged.

## Previous: 0.9.20

0.9.20 brings the achievement surfaces up to Steam's own page. Both the
game-page right column and the plugin page's Achievements tab split the list
into earned and locked sections, mark rare achievements (≤ 10 % of players)
with a gold badge and a "Редких: N" count, sort by rarity, unlock date or name,
and print the exact unlock date and time on every earned row. The plugin page
adds a name/description search and a filter; the right-column panel caps each
section at four rows and expands on demand. Rows and the progress bar animate on
mount, and `prefers-reduced-motion` turns that off. The shared model lives in
`frontend/core/achievement-list.ts`; the backend, Lua and the Rust overlay are
unchanged.

## Previous: 0.9.19

0.9.19 brings the update indicator to the game-page card: it reads the saved
"your version" record and the newest SteamDB build and shows the same gold
banner and Updates-tab dot as the plugin page (#107). Patch notes load eagerly
so the dot is right before the tab is opened. No backend change.

## Previous: 0.9.18

0.9.18 fixes the two bugs 0.9.17 did not actually fix. The version state now
reads a numeric "your version" label as the build the player runs even on a
record saved before 0.9.17, so 22885603 against 26790492 shows the update banner
without re-saving. Refresh works: `cache_clear` was a table-only entry, and
Millennium registers the backend's **global** functions as callables, so the
frontend answered "function not found: cache_clear"; it is a global function now
and the button reports "cache cleared, data is being fetched again".

## Previous: 0.9.17

0.9.17 moves the news list onto the store's own partner-events feed (#103), so
every post finally has its own picture, update posts carry the publisher's
version line, and the feed mixes news and updates the way the store does. A game
without store events falls back to the localized Steam news feed. It also fixes
three bugs: a numeric build typed into "your version" is now compared as that
build instead of the latest one, the game-page card keeps its hook order across
page changes (React #300), and Refresh retries the cache clear once before
reporting a failure. The wrench on update rows is vertically centred.

## Previous: 0.9.16

0.9.16 redesigns the news list after Steam's own store feed (#101): one date
header per day, each post with its own picture (a post without one is a text
card), the "НОВОСТЬ" label and a two-line preview. Updates get their own row: a
wrench, the "SMALL UPDATE OR CHANGELOG" label and the build number. The store
media strip from 0.9.14 is gone — the plugin does not fetch store screenshots
and does not scrape the Community Hub. No backend callable, overlay or stored
schema changed.

## Previous: 0.9.15

0.9.15 brings the plugin page's tabs and store media into the block that sits on
the game page itself (#99): the card now has News/Updates tabs (SteamDB patch
notes with the Steam-news fallback), shows the store's screenshots and trailer
tiles under the news, and its "Open page" link follows the active tab. No
backend callable, overlay or stored schema changed.

## Previous: 0.9.14

0.9.14 is the feature release for the plugin page. The News tab shows the
store's screenshots and trailer tiles under the list (#93), marks posts that
appeared since the last visit (#94), and a manual AppID shows the matched name,
header art and AppID before it is saved (#96). The library home page gets a
shelf with the newest post of each matched shortcut (#95). The DOM placement
helpers finally have fake-document tests (#97). No backend callable, overlay or
stored schema changed; the only new storage key is
`steam-shortcut-news.seen-news`.

## Previous: 0.9.13

0.9.13 fixes the "plugin copy" block on GSE games. Some GSE builds have no
`load_dlls` marker, so the plugin reported the game as Goldberg: the restore
label was wrong and a restore would have written into the Goldberg store while
the game reads GSE. The emulator is now detected from the DLL's store path
string, the read prefers the running emulator's store over a newer foreign one,
and a plugin copy on the real AppID no longer stops the panel from checking the
shortcut AppID store.

## Previous: 0.9.12

0.9.12 fixes the label on the "plugin copy" block: it always said "Restore to
Goldberg" even when the game runs GSE. The button and the hint now name the
running emulator (GSE, Goldberg, or GSE/Goldberg when unknown); the write target
and the backup behaviour are unchanged.

## Previous: 0.9.11

0.9.11 is a patch: the background update check now stops at its deadline
instead of starting one more SteamDB request with the last sliver of budget,
and the record it was for stays first in the rotation. CI is back on the
known-good action pins after the 2026-12-02 Dependabot group moved
`pnpm/action-setup` to a major that hung the Windows job; Dependabot now only
proposes patch/minor updates.

## Previous: 0.9.10

0.9.10 adds bulk overlay actions to the settings panel: **Install in every
game** and **Remove from every game** walk the shortcut list, show progress and
end with a summary. The bulk remove keeps the downloaded achievement icons
(`icons\` and `icons.json`), so a reinstall after a plugin update does not
download them again; it still removes the overlay DLL, `overlay.json` and a
`dxgi.dll` the plugin placed. The per-game remove in the panel keeps deleting
the icons, and install skips shortcuts without a matched Steam AppID.

## Previous: 0.9.9

0.9.9 is a patch after the audit: the loader no longer creates a
`steam_settings\load_dlls` tree beside the game folder when the overlay is
missing (only a `_storage_` proxy still looks next to the real game folder), and
Dependabot keeps the SHA-pinned actions current with a weekly grouped update.
The 0.9.7/0.9.8 overlay was verified in both test beds: DD2 logs
`dx12: backend ready` with one backend per launch, and County logs the
`init: via loader export` path, both hook sets and a real unlock event.

## Previous: 0.9.8

0.9.8 closes the last five audit batches: the low-severity findings across the
backend, the frontend core and UI, the overlay and the build/docs. Dead exports
and duplicated helpers are gone (one redaction helper, one emulator detector,
one entity decoder, one JSON helper module), the overlay stops doing per-frame
work it can cache (one brush, cached layouts, a pooled D3D12 frame buffer,
bounded icon caches), the D3D11 path draws into the current back buffer so
flip-model chains work, unlocks beyond five per poll are deferred instead of
dropped, and the loader reports the real export count and writes its log next to
the overlay it loaded. The UI gains real tab and radiogroup semantics, a single
activation guard and one warning glyph; the installer runs
`pnpm install --frozen-lockfile`, names Node 24, and installs the overlay even
without sound presets; CI verifies all three presets.

## Previous: 0.9.7

0.9.7 is the security wave from the 0.9.6 audit plus the correctness wave that
follows it. The D3D12 renderer borrows the game's device from the presented back
buffer instead of creating its own, and captured queues are owned COM references
that are released when the device changes (detected from the back buffer) or a
draw fails, and a table with no acceptable queue is cleared before the next
attempt. The emulator probe accepts a sibling DLL only when its folder proves
ownership (`steam_emu.ini` or `steam_settings`), the HTTP cache is split per API
key by a non-reversible fingerprint instead of collapsing every account into
one entry, and schema icon paths are contained inside `steam_settings`. CI runs
read-only with every action pinned to a commit SHA; only the tag-only release
job gets `contents: write`.

The correctness wave fixes what the audit found in the write, cache and hook
paths:

- **#31 — the overlay DLL is copied byte for byte.** `overlay_install` copies
  it with `copy_binary_file` (raw `io.open` in `rb`/`wb`), which checks the
  source size after the read and the destination size after the write, so a
  same-length UTF-8 round trip or a short read can no longer ship a corrupted
  `shortcut_news_overlay.dll`.
- **#40 — a failed write is reported.** `write_text` returns true only when
  `utils.write_file` answered `true`, or when the CRT handle's `write` and
  `close` are both checked and each reports success; a `nil` from
  `utils.write_file` no longer counts as success, and a `close` that cannot
  flush its buffer reports the write as failed.
- **#43 — a version-only game folder survives pruning.** `GAME_FILES` is the
  shared list the no-`fs.list_recursive` fallback walks, and it includes
  `version.json`, so a folder that only holds a saved version is not deleted.
- **#44 — a failed JSON replace keeps the previous bytes.** The Windows fallback
  parks the previous file as `<name>.old` and renames the temporary into place;
  when the second rename fails it tries to restore `.old`, and if that restore
  also fails, or the process stops between the two renames, the target is
  missing and the previous bytes are parked in `.old`; the target comes back on
  the next successful write, but nothing cleans the stale `.old` up for you.
- **#33 — the account context retries.** Only a proven account
  (`steamid_known` plus a real SteamID) is cached; a failed or unknown answer is
  reused for `CONTEXT_RETRY_MS` (2 s) and then asked again, and the backoff is
  dropped when `SteamClient.User.GetCurrentUser()` reports a signed-in SteamID
  that differs from the one seen at the failed attempt.
- **#52 — withheld ownership stays unknown.** A positive `game_count` without a
  `games` list, and a bare `response` object, answer `visible: false`; only an
  explicit zero count is a visible empty library, so ownership stays unknown
  instead of becoming `false`.
- **#53 — identical achievement loads share one request.** Concurrent
  `loadAchievementsFor` calls with the same AppID, options and SteamID share one
  in-flight request set, which is dropped when it settles.
- **#34 — clicking the selected shortcut row.** The row handler no longer clears
  `newsOwner` without re-running the news effect; it returns before touching the
  selection, so the tab keeps its claim.
- **#60 — late answers are dropped.** `frontend/core/ui-guards.ts` adds
  `shouldReloadNews` and `stillOn`; the page, the news card and the
  achievements panel capture their AppID and ignore an answer that arrives after
  the player opened another game.
- **#35 — publish before enable.** `hook.rs` stores a detour's trampoline (and
  the slot's target) before `enable()` patches the prologue, resumes the frozen
  threads only after both, and clears the store again when the enable fails.
- **#36 — the thread freeze walks once.** `ThreadFreeze` reads the whole
  toolhelp snapshot before suspending anything, advances it exactly once per
  thread and reserves its handle list before the first `SuspendThread`, so no
  thread is opened twice and nothing allocates while the process is frozen.
- **#38 — D3D11 device loss is recovered.** The D2D renderer is dropped and
  rebuilt after `D2DERR_RECREATE_TARGET`, `DXGI_ERROR_DEVICE_REMOVED`/`RESET`
  or a presented device pointer that differs from the cached one; any other
  error only logs.
- **#39 — the installer stages outside the scan path.** `install.ps1` stages in
  `%TEMP%\shcut-news-install-<pid>`, copies the previous install to
  `%APPDATA%\shcut-news\backup\<version>`, swaps with two same-volume renames
  through `.scn-swap`/`.scn-old`, recovers an interrupted run, refuses
  duplicate plugin folders, and `-DryRun` prints the plan without touching
  anything.

The medium wave finishes the same release across the five lanes:

- **Overlay and loader.** `DllMain` only records the module handle, disables
  thread-library calls and spawns an init thread whose first statement is a
  `LoadLibraryW(kernel32)`/`FreeLibrary` gate that parks until `DllMain`
  returns; the `dxgi.dll` proxy calls the new `overlay_start` export, and both
  paths meet in `start_once` where the loser returns. `install_flip` falls back
  from a D3D12 dummy to a D3D11 `FLIP_DISCARD` dummy for the same Present class,
  and a failed `ExecuteCommandLists` detour no longer aborts the Present hook
  (`SHORTCUT_NEWS_NO_D3D12=1` forces the fallback). The loader forwards both
  six-argument `DXGID3D10*` exports.
- **Backend.** The repair writes `steam_appid.txt` only after the schema is
  created and never overwrites one; overlay install edits GSE's
  `configs.overlay.ini` only when it still enables GSE's overlay and answers
  `write-failed` when that edit fails; achievement-store writes are atomic
  (temporary, size-checked, `.old` restored); all 25 frontend callables are
  wrapped so a raise answers JSON; the store cache is 20 s so the 15 s probe
  poll hits it and `data_restore` clears it; `overlay_status`/`overlay_install`
  read `steam_api64.dll` once; INI sections compare case-insensitively.
- **Frontend core.** Every callable call is bounded (15 s default, 25 s for
  `api_get`/`emulator_stamp`/`read_emulator_achievements`, 60 s for writes,
  per-call override); `saveConfig`/`saveMapping` answer `false` and the
  settings panel reports a refused write; a version pass examines at most 25
  records and 120 s, rotates what it missed to the next pass, shares one
  request per Steam AppID and never overlaps; unknown achievement progress is
  `null` and renderers gate on `progressSource`.
- **UI.** The toast layer is `2147483647` above the floating card's
  `2147482000`, `achievementsLoadKey` keeps display-only settings and unrelated
  mapping writes from refetching, and the settings panel states that the key is
  stored unencrypted in the client's local storage and only sent to
  `api.steampowered.com`.

The build and docs wave closes the same audit's tooling gaps: `install.ps1`
gains `-Uninstall` (it keeps `%APPDATA%\shcut-news` by default and prints where
it is; `-PurgeData` deletes that folder, `-DryRun` prints the plan), CI parses
both PowerShell scripts and dry-runs the install and uninstall paths, the
version guard checks the README badge text and alt text, `tests/docs.test.mjs`
keeps the callable list, the module/test maps and the badge from drifting, and
release notes move from gitignored `build/` to tracked `docs/releases/`, which
the tag job publishes as the release body.

## Release history

### 0.9.6 — the fix offer follows the probe

- The panel used its own guess to decide whether to offer **Исправить**, so
  RUNE (Slime Rancher 2), GOG (Ancestors) and emulator folders without evidence
  still showed the button after the backend had said no. The offer now uses the
  backend's `suggested` flag, which excludes RUNE/CODEX/GOG and folders without
  a store, a settings folder or an AppID file.
- The empty-store hint suggests SteamAutoCrack when a repack never creates an
  emulator store (Elin), because that is outside the plugin.

### 0.9.5 — GOG builds are not emulators

- A genuine Valve `steam_api64.dll` next to `Galaxy64.dll` is a GOG build, not
  an emulator: the probe reports `emulatorType: "gog"`, never offers
  **Исправить**, and the panel says the copy has no Steam emulator instead of
  pretending the store is merely empty.
- `emulator_write_schema` refuses such a folder with `gog-build`, so a stray
  click cannot create `steam_settings` in a GOG game.
- KCD2 note: its RUNE store is empty because the game never wrote an unlock
  there; switching that copy to gde_fork keeps the same Goldberg store path
  (`%APPDATA%\Goldberg SteamEmu Saves\<appid>`), which the plugin reads.

### 0.9.4 — emulator discovery, AppID file and honest empty states

- `find_emulator_dll` probes the layouts repacks actually use — Unity under
  `<Game>_Data\Plugins\x86_64`, Unreal under
  `Engine\Binaries\ThirdParty\Steamworks\<version>\Win64` — so the repair
  works for Gacha Capsule Shop, Slime Rancher 2, Elin and similar builds.
- The consent-gated fix also writes `steam_settings\steam_appid.txt` when it is
  missing, because a repack without it is the usual reason the emulator writes
  no store at all.
- RUNE/CODEX are not offered a schema (they take achievement names from the
  game); the probe reports the emulator kind and the panel skips the offer.
- Empty progress is explained in one line instead of a bare "list only": no
  emulator in this copy, RUNE/CODEX manage achievements themselves, or the
  emulator is set up but its store is still empty.

### 0.9.3 — the emulator fix writes into the right game

- `getShortcutExe` asks `GetAppOverviewByAppID` first and validates any details
  answer against the AppID it claims; a mismatched object is treated as no
  answer, so one game's path can no longer leak into another's offer.
- The panel re-reads `currentAppId()` and the launch path when the player
  confirms. A stale offer is dropped and re-probed with a message instead of
  writing into the previous game's folder.
- The probe answer is ignored when the backend echoes a path other than the one
  asked about.
- New `fixStalePath` string in EN and RU; regression tests for the path
  resolution in `tests/core.test.mjs`.

### 0.9.2 — sound library and no duplicated data

- `%APPDATA%\shcut-news\sounds\` is the library: the plugin seeds it once from
  `overlay\sounds\` (default, two mathwave presets), then never touches it again.
  Drop any `.wav` in, press refresh in the settings and pick it.
- `sound_list` / `sound_select` / `sound_get` replace `sound_set`,
  `sound_status` and `sound_reset`; the 2 MB base64 upload and its validation
  are gone, and `backend/base64.lua` keeps only `encode` (for the client toast).
- The overlay reads `sound.json` + `sounds\<selected>` (falling back to
  `sounds\default.wav`) on every toast. `load_dlls` no longer gets a
  `notification.wav`; an old copy is deleted on install and on status.
- Removed the data-folder mirrors: no `overlay.json`, `icons.json` or
  `icons\` in `%APPDATA%`; a one-time pass deletes the stale ones and prunes
  empty `<appid>\` folders. `achievements.json`, `meta.json` and
  `version.json` stay.
- `overlay_status` registers an existing install, so games set up before 0.9.0
  finally enter `installs.json` and get the shared sound and settings.
- The bundled presets are `default.wav`, `mathwave.wav` and
  `mathwave-2.wav`.

### 0.9.1 — SteamDB builds, manual versions and update toasts

- `backend/steam.lua` whitelists `steamdb.info/api/PatchnotesRSS/` with a
  10-minute TTL. The feed's edge answers a browser user agent with 403, so the
  request keeps the plugin's own UA; only the RSS path is allowed, never the site.
- `frontend/core/rss.ts` parses the feed without a dependency: entities,
  RFC-822 dates, `build#<id>` guids and `media:thumbnail`; a broken or empty
  body is an empty list, never an exception.
- `requestRaw` shares the in-flight dedup and the 20 s timeout with the JSON
  path and hands the body back as text; `fetchPatchNotes` uses it.
- The Updates tab prefers SteamDB and falls back to Steam news (`isUpdatePost`)
  with a source chip; the tab carries a dot when a newer build exists.
- `version_get` / `version_set` / `version_list` store `version.json` per
  shortcut; the tab edits the label inline and records the current build.
- `version-watch.ts` checks every 30 minutes and raises one neutral toast per
  build, writing `notifiedBuild` only after the host accepted the event.
- `UpdateToastCard` is the first non-gold toast: gold stays reserved for earned
  achievements.

### 0.9.0 — plugin data folder and custom notification sound

- `backend/data.lua` owns `%APPDATA%\shcut-news`: `sound.wav`/`sound.json`,
  `installs.json` and one folder per shortcut with `achievements.json`,
  `meta.json`, `icons.json`, `icons\` and `overlay.json`. JSON writes are
  atomic; binary files bypass the UTF-8 text helpers.
- `read_emulator_achievements` mirrors every non-empty emulator read into the
  copy and answers from it (`source: "plugin"`, `cached: true`) when all stores
  are empty, so the panel keeps showing the last known progress.
- `data_status` / `data_clear` / `data_restore` back the new **Plugin data**
  settings card and the side panel's **Restore to Goldberg** action; removing the
  overlay never deletes the copies.
- `overlay_install` registers the install, mirrors `overlay.json` and restores
  the icon manifest/art from the copy when `load_dlls` lost them;
  `overlay_icons` mirrors what it writes.
- `sound_set` / `sound_reset` / `sound_get` / `overlay_refresh` plus
  `backend/base64.lua` replace the notification sound: `RIFF`/`WAVE` only, at
  most 2 MB, name sanitised, copied byte for byte into every installed game.
- Settings gains a **Sound** card (toggle, WAV picker, Play, Restore default,
  status line) and a **Plugin data** card (root, size, per-game rows, clear).
- The Steam-window toast plays the same sound (new `toastSound` setting).
- Fixed a latent 32-bit Lua bug: AppIDs above 2³¹ were formatted with `%d` and
  truncated, which broke realistic shortcut AppIDs.

### 0.8.1 — black UI, news thumbnails and a finished toast

- The plugin UI moved off Steam's blue onto a neutral black palette: surfaces
  carry no hue, the accent is neutral white, and gold is reserved for
  achievements. `ui-css.ts` is built from the theme tokens instead of
  duplicating hex values.
- The `/shortcut-news` page fills the window (no 980 px cap) and the narrow
  plugin settings panel stacks its wide rows so nothing overflows.
- Text-only news posts fall back to the game's store header art, so the news
  list always has a thumbnail.
- The emulator schema write follows the emulator's `steam_api64.dll` — next to
  the exe, in `_storage_`, or in a sibling folder. KCD2's RUNE build keeps it in
  `Bin\Win64Shared`, where the write used to fail with "no emulator".
- The overlay status card in the right column can be folded away with a
  remembered Hide/Show toggle.
- The toast springs in over 420 ms, lives 6 s and fades out over 240 ms; rare
  achievements (≤ 10 %) draw rotating gold rays and a counter-rotating pulsing
  ring behind the icon, fed by the `percent` field in `icons.json`.

### 0.8.0 — in-game toasts in D3D12 games

- `Present`/`Present1` are function detours (`retour`) for both swap chain
  classes. Rewriting the vtable is what DD2 treated as tampering.
- The D3D12 command queue is learned from an `ExecuteCommandLists` detour on a
  throwaway queue; the first direct queue that owns the back buffer is used.
- `dx12.rs` paints the toast with Direct2D into a WIC bitmap, uploads it as a
  texture and submits **one** command list per frame: upload, barrier, draw,
  barrier back to `PRESENT`. The frame is skipped while the previous one runs.
- The missing `IASetPrimitiveTopology` was why the earlier D3D12 backend drew
  nothing while clears and uploads looked healthy.
- The back buffer comes from `IDXGISwapChain3::GetCurrentBackBufferIndex` with
  `last present count % buffer count` as the fallback for proxy swap chains.
- A per-frame device-ownership check rebuilds the backend after a graphics
  settings change; a failed rebuild is retried after 10 s.
- The panel no longer refuses DX12 games, and `dx12_demo.exe` verifies the path
  without a game.

### 0.7.6 — toast layout and live icon refresh

- Toast text used `DWRITE_WORD_WRAPPING_NO_WRAP` plus a character cut, so long
  Cyrillic names drew outside the card. The toast is 340×108 and every block is a
  DirectWrite layout with wrapping, trimming and an ellipsis inside a clip.
- The overlay re-checks `icons.json` every ~5 s and re-runs the download when it
  changes, so a sync during play is picked up without a restart.
- The icon downloader gained a single-flight guard.

### 0.7.5 — achievement art in the toast

- `overlay_icons` writes `load_dlls\icons.json` with Steam CDN URLs (https and
  Steam hosts only); the overlay downloads the missing images through WinINet
  into `icons\<apiname>.<ext>` with a signature check, a 1 MB cap and 8 s
  timeouts.
- `state::icon_for` tries the schema first and then the cache; the Test toast
  falls back to the first cached icon. Without a key or offline the gray
  placeholder stays.

### 0.7.4 — a loader for emulators without `load_dlls`

- RUNE keeps the genuine Valve `steam_api64.dll` (1065 exports, no `load_dlls`)
  and substitutes `Steam\steamclient64.dll`; CODEX and the regular Goldberg
  build have no hook either. The plugin now ships `overlay/dxgi.dll`, a
  dependency-free proxy that forwards every system dxgi export and loads the
  overlay from `load_dlls`.
- `overlay_status` reports `emulator`, `emulatorAppId`, `emulatorUser`,
  `exe64`, `loader`, `loaderReason`, `loaderPath`, `loaderInstalled` and
  `loaderConflict`; the panel installs the proxy only for 64-bit games and never
  overwrites a foreign `dxgi.dll`.
- The overlay checks `exe` in `overlay.json` and stops in the wrong process.
- Migration cards are offered only when the running emulator is Goldberg or GSE.
- Fixed: `overlay_migrate_saves` and `overlay_migrate_achievements` were defined
  but missing from the exported table, so the panel buttons could not reach them.

### 0.7.3 — DX12 safety and emulator migration

- The overlay probes `d3d12.dll`/`D3D12Core.dll` for up to 15 s before touching
  D3D. A DX12 game gets no D3D11 device and no Present hook, which removed the
  DD2 stack overflow where REFramework hooked the same vtable. The hook also
  gained a re-entrancy guard and `deactivate()`.
- `overlay_status` reports `renderer`, `saves` and `achievements`.
- **Copy saves** moves a RUNE/CODEX/GSE `remote` tree into the Goldberg store,
  with a backup of every overwritten file. **Migrate achievements** merges the
  old unlocks into Goldberg's `achievements.json`.
- The watcher reads both `GSE Saves` and `Goldberg SteamEmu Saves`.
- Documented why gbe_fork is not used for the overlay: its regular build has no
  `load_dlls` and it stores saves in `%APPDATA%\GSE Saves`.

### 0.7.2 — actionable GSE loader notice

- Installing over a regular Goldberg build no longer prints the "experimental
  build required" warning twice; the persistent loader notice explains the
  missing `load_dlls` hook, links the official Goldberg page and gives the exact
  `experimental\steam_api64.dll` swap path.
- **Check again** re-reads the DLL without reopening the page. While the loader
  is missing, Enable/Test are hidden and Remove stays available.

### 0.7.1 — repeatable overlay test

- Test bumps `testSeq` in `overlay.json`; the renderer shows a test toast only on
  a rising value, so repeated tests work and a stale flag never replays.
- The test toast takes an icon from the game's schema instead of an empty square,
  and `sound: false` is honoured.

### 0.7.0 — in-process achievement overlay

- The old GSE overlay offer and the `emulator_overlay` endpoint are gone. The
  plugin ships `shortcut_news_overlay.dll`, a Rust renderer loaded through GSE's
  experimental `load_dlls`.
- It hooks `IDXGISwapChain::Present`, renders a compact Steam-style toast into a
  BGRA texture and blits it with a D3D11 shader, so 10-bit/HDR swap chains work;
  DirectWrite keeps Cyrillic readable.
- It watches GSE saves for the shortcut, real and extra AppIDs, primes a
  baseline, suppresses imports and old unlocks, dedupes, queues up to three
  toasts and plays a bundled WAV.
- Limit at the time: D3D11 only; DX12 and Vulkan fell back to the client toast.

### 0.6.0 — honest data, translations and release hygiene

- `getShortcuts()` tells an unreadable library (`null`) apart from an empty one;
  a SteamID the backend cannot prove is no longer treated as the signed-in
  account; store guesses are persisted only after `appdetails` confirmed them.
- Failure kinds `invalid-url`, `internal` and `not-allowed` describe the local
  proxy; user text comes from Steam's body only.
- One EN/RU dictionary drives every user-facing surface, following the Steam
  client language, with localized dates and plurals.
- The archive contains a `steam-shortcut-news/` folder with LICENSE and README,
  the installer stages and rolls back, and CI guards version/tag consistency.

### 0.5.1 — in-game achievement notifications (GSE overlay offer)

- The panel offered GSE's experimental overlay by flipping one key in
  `configs.overlay.ini` after an explicit confirmation.
- Replaced in 0.7.0 by the plugin's own renderer; kept here because the 0.7.x
  docs still refer to the old offer.

### 0.5.0 — emulator achievement repair, with consent

- The panel reads stores under both the real Steam AppID and the shortcut AppID.
  GSE/Goldberg key files by the AppID the game process saw, which for a shortcut
  is the shortcut AppID.
- A read-only probe explains the game folder: executable, `steam_api64.dll`,
  whether it looks like GSE/Goldberg, which store folders exist, and whether
  `steam_settings\achievements.json` is present.
- When the emulator has saves but no schema, the panel offers a fix that writes
  only that file, never overwrites an existing one and never touches the AppID,
  saves or binaries. Decisions are stored per shortcut.

### 0.4.0 — live unlock toast

- `emulator_stamp({ appid })` returns the newest file time across the five stores
  plus the store that owns it, without parsing.
- While a shortcut page is open the panel polls once a minute, re-reads only on a
  change, diffs the snapshot, treats a burst larger than five as an import and
  ignores unlocks older than fifteen minutes.
- New unlocks go through an event bus that drops duplicates and survives a broken
  listener; the toast host queues bursts, slides in from the right, auto-dismisses
  after five seconds and opens the achievements tab on click.
- The toast is labelled as local, never as Steam, and a setting plus a "Show test
  toast" preview were added.

### 0.3.2 — the panel actually appears

- The right column is found on the live client: section class matching, then
  weaker geometry, heading-text and tallest-container fallbacks.
- The panel retries on every placement tick and warns only after twenty failures.
- Layout mirrors the native section: highlight box around the progress summary,
  48 px icon cells with a "+N" tile, featured unlocks, and the "My achievements"
  link. List-only games show the grid without claiming a locked count.

### 0.3.1 — achievements in the right column

- Steam's own right-column achievements section replaced the strip-only view:
  summary, progress bar when a source exists, featured unlock, icon rows and a
  link to the full page.
- Reuses `AppDetailsSection`/`RightColumnSection` and the achievement CSS modules;
  the compact strip remains as a fallback.

### 0.3.0 — achievements from local emulator stores

- Steam keeps achievements per AppID on its servers and a shortcut has none, so
  the plugin reads the files an emulator writes: GSE, Goldberg, OnlineFix, RUNE
  and CODEX. Nothing is pushed into Steam and nothing is written back.
- `emulator_formats.lua` holds the pure parsers (BOM/CRLF INI, quoted values,
  the RUNE time-only rule, GSE JSON). `emulators.lua` builds the five fixed
  paths, validates the AppID, picks the newest file (priority order breaks ties),
  caches one answer per AppID for 10 seconds and reads only.
- `read_emulator_achievements` never throws; invalid AppIDs and missing stores
  answer an empty result, and the frontend treats that as unknown, not 0/N.
- Progress is marked "local, not Steam"; Steam progress always wins. Limits:
  only emulated copies have stores, the AppID must match, and the plugin never
  touches `steam_api64.dll`.

### 0.2.0 — honest failures, verified matches, placement

- Typed API failures (`auth`, `privacy`, `rate`, `server`, `network`, `http`,
  `parse`, `no-context`) instead of silent empty lists, plus a negative cache so
  a broken key cannot cause a request storm. The cache is capped at 256 entries,
  every request has a 15 s timeout, and the key is redacted.
- Store guesses are verified against `appdetails` (name and type) before they are
  trusted; DLC and soundtracks are no longer accepted as the game.
- An honest achievements model: Steam progress only when Steam answered, a
  matching local store can supply it, otherwise the list and rarity without a
  bar. Missing key, private profile and empty list are separate states.
- Placement: one watcher, a layout-based candidate predicate, a borrowed
  CSS-marked host, and a floating card after three misses.
- Settings, sanitised config and mapping stores, tests and CI.

### 0.1.0 — first release

- Lua backend that proxies the Steam Web API with a whitelist and a TTL cache.
- Name-to-AppID matching: manual override, owned games, store search with
  scoring.
- News page (`/shortcut-news`) with News and Updates tabs, and a news block
  inside the shortcut's game page.
- Achievements from the Steam Web API: list, rarity, unlock state, hidden
  entries, progress bar.

## Next

### Vulkan games (0.10.0)

An implicit Vulkan layer registered under
`HKEY_CURRENT_USER\SOFTWARE\Khronos\Vulkan\ImplicitLayers`, gated on
`<exe_dir>\steam_settings\load_dlls\overlay.json` so it only loads into games the
panel set up. It negotiates through `vkNegotiateLoaderLayerInterfaceVersion`
(v2) and draws the same toast bitmap `toast_image.rs` already produces. The
loader skips implicit layers for elevated processes, which has to be documented.

