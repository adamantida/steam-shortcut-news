# Architecture

Shortcut News is a Millennium plugin with two halves: a React bundle that draws
inside the Steam client's CEF browser, and a Lua backend that does every network
and filesystem call. A third, optional piece — a Rust `cdylib` plus a
`dxgi.dll` proxy — draws achievement toasts inside the game.

```
Steam UI (CEF)                                  Lua VM (Millennium)
  index.tsx                                       main.lua      callables, file helpers
   ├─ /shortcut-news   page.tsx                   steam.lua     whitelist, TTL cache, HTTP
   ├─ game page block  app-card.tsx               emulators.lua 5 stores, read-only
   ├─ right column     achievements-side-panel    emulator_formats.lua  pure parsers
   ├─ client toast     unlock-toast.tsx
   └─ settings         settings.tsx                     │
          │  MILLENNIUM_API.callable (JSON)             │ HTTPS
          └──────────────────────────────────────────────┴──▶ api.steampowered.com
                                                              store.steampowered.com
Game process (D3D11 / D3D12)                    Panel install
  Present detour ──▶ toast  ◀── shortcut_news_overlay.dll ◀── load_dlls or dxgi.dll
```

The rule of thumb: **TypeScript draws, Lua reads, Rust renders**. Nothing in the
frontend touches a file; nothing in Lua draws; the overlay never talks to Steam.

## 1. Frontend

`frontend/index.tsx` registers the `/shortcut-news` route and the plugin panel,
hooks Steam's window creation, runs the single placement watcher and mounts the
toast host. Rendering lives in `components/`, logic in `core/`.

| Module | Responsibility |
|---|---|
| `index.tsx` | Entry point: route, panel, window hooks, placement timer, error boundary |
| `components/page.tsx` | Full page: searchable shortcut sidebar, hero header with the game art and stats, segmented tabs, one content panel for News / Updates / Achievements |
| `components/app-card.tsx` | The block inside the game page: inline in the placeholder or floating fallback |
| `components/achievements-side-panel.tsx` | Right-column panel: compact summary, featured unlock, earned/locked icon rows with `+N` and tooltips, collapsed service disclosure |
| `components/achievements-strip.tsx` | Compact achievements strip inside the news block: icons with rarity and unlock-time tooltips |
| `components/achievements-view.tsx` | Full achievements tab: summary, filter/sort/search toolbar, grouped rows with unlock date-time and the rare treatment |
| `components/news-list.tsx`, `news-row.tsx` | Store-style news list: date groups, per-post picture, NEWS label, unread dot; the update row with a wrench and a build line |
| `components/home-shelf.tsx` | Library home shelf: the newest post of every mapped shortcut, hidden when nothing has news |
| `components/unlock-toast.tsx` | Client toast: card, queue, slide-in host, settings preview |
| `components/settings.tsx` | Settings panel; states where the API key is stored and reports a refused save |
| `components/error-boundary.tsx` | Keeps a render error from taking down the Steam page |
| `core/api.ts` | Steam endpoints, payload types, `ApiResult`; the only module that builds URLs. Deduplicates in-flight requests (20 s), normalises emulator payloads, reads the store news feed |
| `core/errors.ts` | `ApiFailure` kinds and redacted messages shared by api, resolve and the UI |
| `core/json.ts` | Neutral accessors for bridge answers: `parseObject`, `asText`, `asNumber`, `asBool` |
| `core/backend.ts` | `callable(...)` bindings for the Lua methods; every call is bounded (15 s default, 25 s for `api_get`/`emulator_stamp`/`read_emulator_achievements`, 60 s for writes, trailing per-call override) |
| `core/plugin-data.ts` | Typed bindings for `data_status`/`data_clear`/`data_restore` |
| `core/sound.ts` | Sound library: list, select, base64 fetch for the client toast |
| `core/resolve.ts` | Shortcut → AppID matching, owned-games cache, achievements loader |
| `core/news-seen.ts` | The unread marker: newest post seen per shortcut, prefix/date comparison, bounded storage |
| `core/card-updates.ts` | The card's Updates source: SteamDB notes first, filtered Steam news as the fallback |
| `core/news-group.ts` | Groups the newest-first news list into local calendar days for the date headers |
| `core/manual-match.ts` | The pure decision behind the manual AppID confirmation: confirm, not-game, gated, failed |
| `core/home.ts` | Home shelf selection and the geometry-based scrolling-column anchor |
| `core/achievements-model.ts` | Merges schema, player progress, rarity and local progress into one list |
| `core/achievement-list.ts` | The list model both achievement surfaces render: rarity threshold, earned/locked groups, filters, concealed-text search and the four sort orders |
| `core/achievement-panel.ts` | The compact game-page panel model: the featured unlock, the earned/locked icon rows and their overflow |
| `core/overlay.ts` | Overlay status/install/remove/test, icon sync, migration calls |
| `core/ui-guards.ts` | Pure click/async ownership guards: `shouldReloadNews`, `stillOn`, `achievementsLoadKey` |
| `core/emulator-fix.ts`, `emulator-schema.ts` | Read-only probe and the consent-gated schema write |
| `core/local-schema.ts` | Reads the emulator's own `steam_settings\achievements.json` as the definitions fallback when Steam has no schema (no key, offline, delisted); maps icon hashes onto the CDN |
| `core/unlock-watch.ts`, `unlocks.ts` | 60 s stamp watcher, snapshot diff, event bus, duplicate suppression |
| `core/dom.ts` | Placeholder detection, marking and restore |
| `core/steam-layout.ts` | Hashed Steam CSS-module lookup and right-column anchor |
| `core/steam.ts` | Name normalisation, noise words, scoring, text cleanup, first image, AppID parsing |
| `core/store.ts`, `use-store.ts` | localStorage config and mappings, sanitising, React bindings; `saveConfig`/`saveMapping` answer `false` when storage refuses |
| `core/context.ts`, `library.ts`, `router.ts` | SteamID/context, shortcuts, current AppID |
| `core/strings.ts` | EN + RU tables and formatters |
| `core/theme.ts`, `format.ts`, `navigation.ts`, `selection.ts`, `debug.ts`, `use-language.ts` | Colours and `LAYER` z-index constants, formatting, links, selection, debug flag, language |
| `core/ui-css.ts` | Injected `scn-*` stylesheet built from the theme tokens: hover, focus, keyframes, reduced motion |

### Placement

Steam's class names are hashes that change between releases, so the block is
not attached to a class. It looks for the dashed "some information is missing"
box that Steam draws on a shortcut page — a layout property, not a name.

`isPlaceholderCandidate(metrics)` requires a dashed border, at least 240 × 60
pixels, `display` not `none`, `position` not `fixed`, and fewer than 600
characters of its own text. The largest match wins. The box is **borrowed, not
rebuilt**: it gets a `data-shortcut-news-host` attribute and one shared
`<style>` element clears its border and padding and hides its children. Nothing
is written inline on Steam's nodes and nothing is removed, so removing the
attribute gives the box back exactly as it was. The plugin's own mount point
carries `data-shortcut-news-card`; it fills the borrowed box and resets the
placeholder's centered text, so the card is its own layout.

One timer for the whole client re-checks every two seconds, follows a replaced
library document and re-inserts the block after Steam re-renders. After three
consecutive misses without a placeholder it falls back to a floating card; when
a placeholder appears again the card goes back inline. The React root is created
before the box is marked, so a failed mount leaves Steam's box untouched. A
`beforeunload`/`pagehide` guard stops the timer and restores the box.

### Right column

The achievements panel is mounted separately, above Notes and Screenshots. It
finds the column through Steam's `RightColumnSection` CSS module, inserts a root
before the first section, and reuses `AppDetailsSection`, `SectionHeader` and the
achievement classes for native spacing and typography. When the module or the
column is missing the panel is not mounted and the compact strip inside the news
block remains as a fallback.

### News and updates

The list copies Steam's store news feed (#101): one uppercase date header per
local day, then that day's posts. A post shows its own picture extracted from
the post body (`firstImage`), never one shared game header; a post without a
picture is a text card. The "НОВОСТЬ" / "NEWS" label sits above the title, and
the feed label and date close the row.

The feed itself is the store's own partner-events endpoint
(`/events/ajaxgetpartnereventspageable/`, cached for ten minutes): it carries the
per-post picture (served from `clan.akamai.steamstatic.com/images/<clanid>/<hash>`),
the update type (event types 12 and 14) and the publisher's version line. A game
with no store events falls back to the localized `ISteamNews` feed, which has no
pictures. There is no store-media strip and no Community Hub scraping.

Update rows use the store's other design: a wrench instead of a picture, the
"SMALL UPDATE OR CHANGELOG" label, the title, the version line (the publisher's
"Version Number: …" for a store event, `Build 26543859` for a SteamDB note) and
a two-line summary. The page's Updates tab, its filtered-news fallback and the
card's Updates tab all render through the same row.

The card also reads the shortcut's saved version record and the newest SteamDB
build, so its Updates tab gets the same "update available" dot and gold banner
as the page (#107). Patch notes load eagerly for that dot, exactly like the
page's tab badge.

### Home shelf

The library home page gets one shelf (#95) with the newest post of every mapped
shortcut. The host is inserted as the first child of the page's own scrolling
column, found by geometry (`findHomeContent`): a `div` that spans at least 55 %
of the window width, starts near the left edge, is at most one viewport tall and
actually overflows. No column, no shelf — the plugin never guesses a place to
put it; the route must be `/` or `/library/home`. News requests are capped at six
shortcuts and one post each, and the shelf renders nothing when no shortcut has
news, so the home page is never given an empty box.

### Visual layer

`core/theme.ts` holds every colour, radius, spacing and type value; components
do not invent hex values. The palette is neutral black: `SURFACE_DEEP`,
`SURFACE` and `SURFACE_RAISED` have equal RGB channels, `ACCENT` is a neutral
white used for the selected row, chips, tab underline and the focus ring, and
`GOLD` is the only hue in the system. Gold marks achievements only — progress
fill, unlock date, rare/featured entries, the local-store badge and "all
unlocked". Steam's `#66c0f4` is deliberately absent: the client UI is black, not
navy. A test in `tests/core.test.mjs` fails if a surface or the accent picks up a
hue, if the achievement gold changes, or if the stylesheet reintroduces the old
blue.

`core/ui-css.ts` builds one `scn-`prefixed stylesheet from those tokens (values
are interpolated, never duplicated — the duplicated hexes are how the sheet kept
the blue after the theme changed) and `ensureUiStyles` injects it once per
document, for both the library window and the main document; `removeUiStyles`
runs on teardown and when the library document is replaced. The sheet exists
because inline styles cannot express hover, focus, keyframes or
`prefers-reduced-motion`, and Steam's hashed CSS-module class names change
between client releases.

Two layout rules come with it. The `/shortcut-news` page fills the window: its
content column has no `max-width` cap, so the news list reaches the right edge
instead of stopping at two thirds. The plugin settings panel is rendered by
Millennium into a narrow column (~340 px), so wide rows use Steam's `Field`
`childrenLayout="below"`; in its default inline layout the control column is
capped at 50 % of the row and cannot shrink, which is what pushed the key field
past the panel edge.

Motion lives in the same sheet. `.scn-reveal` fades a row in from 6 px with a
36 ms stagger (`--scn-index`, capped at 8), `.scn-panel-enter` brings the
game-page panel in once, `.scn-progress__fill` grows the progress bar from
`scaleX(0)` on mount, `.scn-hero-enter` / `.scn-page-enter` / `.scn-tab-panel`
introduce the redesigned page, and the rare treatment adds a rotating gold
border (`--scn-rare-angle`), a pulsing aura, slowly turning rays that start
outside the icon, and a hover shimmer that loops while hovered. The rare row
keeps `overflow: visible` and clips only its shimmer child, so the aura and rays
are not cut off; the compact panel's featured icon keeps the aura/rays even when
the newest unlock is common. Durations stay between 160 and 700 ms (the rare
border is 7 s and the rays 14 s), a re-render does not restart them, and the
`prefers-reduced-motion` block disables every one while keeping a static gold
outline, aura and badge.

The achievement list is one model (`core/achievement-list.ts`): rarity at
Steam's 10 % threshold, the earned/locked split, the filter, the concealed-text
search and four sort orders; the plugin page renders it. The compact game-page
panel uses `core/achievement-panel.ts` for the featured unlock and the 8/6 icon
rows with overflow, and the full page carries the grouped list.

`LAYER` in `core/theme.ts` fixes the two plugin-wide fixed layers: the floating
news card is `2147482000` and the toast host and its card are `2147483647`. The
toast must stay above the card because the card host is appended later, and
equal z-index would let DOM order decide; the settings toast preview uses the
toast layer too.

## 2. Backend

| Module | Responsibility |
|---|---|
| `backend/main.lua` | Lifecycle, every frontend callable, file helpers, SteamID lookup from `loginusers.vdf` |
| `backend/steam.lua` | Endpoint whitelist, TTL cache, negative cache, `http.get`, User-Agent |
| `backend/emulators.lua` | Five fixed store paths, AppID validation, newest-file choice, 20 s cache, `stamp` |
| `backend/emulator_formats.lua` | Pure INI and GSE JSON parsing — no filesystem, network or Steam globals |

### Callables

Millennium registers the backend's **global** functions as callables; the
returned table must list the same names (the docs test compares it). A function
that is only a table entry is not reachable from the frontend: 0.9.17's
`cache_clear` was exactly that and answered `function not found`.

`backend/main.lua` returns one table; a function missing from it is unreachable
from the frontend. It exports twenty-six frontend callables plus three
Millennium lifecycle hooks:

```text
log_frontend  api_get  cache_clear  get_context
read_emulator_achievements  emulator_stamp  emulator_probe  emulator_write_schema
read_local_schema
overlay_status  overlay_install  overlay_remove  overlay_test  overlay_icons
overlay_migrate_saves  overlay_migrate_achievements  overlay_refresh
sound_list  sound_select  sound_get
data_status  data_clear  data_restore
version_get  version_set  version_list
on_frontend_loaded  on_load  on_unload
```

The last three are Millennium lifecycle hooks, not frontend callables.
`tests/docs.test.mjs` fails when this list and the returned table differ, so
keep it one name per token.

Every callable answers JSON and never raises. `api_get` returns an envelope so
the frontend can tell a failure from an empty answer:

```json
{"ok":true,"status":200,"body":"...","cached":false}
{"ok":false,"status":403,"error":"forbidden","body":"...","cached":false}
```

`get_context` reads `config\loginusers.vdf`. `MostRecent "1"` is the canonical
marker, but newer clients can omit it; the lookup then takes the only account,
the newest `timestamp`, or `AutoLogin "1"`. A stray `MostRecent` outside an
account block is ignored. The frontend keeps an unknown answer for 2 s and
retries, so an early-startup miss cannot pin ownership off for the session.

### Whitelist

Everything outside this list is refused before a request is made:

- `api.steampowered.com/ISteamNews/`
- `api.steampowered.com/ISteamUserStats/`
- `api.steampowered.com/IPlayerService/`
- `store.steampowered.com/api/storesearch/`
- `store.steampowered.com/api/appdetails` (`filters=basic`)
- `store.steampowered.com/events/ajaxgetpartnereventspageable/` (the store news
  feed: per-post pictures, update type and version line; ten-minute cache)
- `steamdb.info/api/PatchnotesRSS/` (build numbers; the RSS path only, never
  the HTML site)

The API key is redacted from log lines and error strings and never appears in a
cache key.

### Caches

Backend, keyed by host, the redacted path and — when the request carries a
non-empty `key` or `access_token` — a non-reversible 64-bit fingerprint of that
value. The fingerprint keeps entries per account; the raw key is never stored
or logged. A keyless endpoint keeps one shared public entry:

| Data | TTL |
|---|---|
| News (`ISteamNews`) | 10 minutes |
| Achievement schema (`GetSchemaForGame`) | 24 hours |
| Worldwide rarity (`GetGlobalAchievementPercentagesForApp`) | 24 hours |
| Player progress (`GetPlayerAchievements`) | 5 minutes |
| Owned games (`GetOwnedGames`) | 1 hour |
| Store search | 24 hours |
| SteamDB patch notes | 10 minutes |
| App details | 24 hours |
| Emulator stores (one answer per AppID) | 20 seconds |

Failures are cached too, so a broken key cannot cause a request storm: 401/403
and 429 for 60 seconds, 5xx and network errors for 30 seconds. The HTTP cache is
capped at `MAX_ENTRIES` (256) and evicts the oldest. Every request has a 15
second timeout. `cache_clear` empties the HTTP and emulator caches together.

The emulator store cache is 20 seconds — longer than the panel's 15 second
probe poll, so a poll is served from cache instead of re-reading five stores.
`data_restore` and a successful achievement migration clear it after writing,
so the next read sees the new store.

Frontend: in-flight requests are deduplicated by URL with a 20 second timeout.
The owned-games list is cached for 1 hour, keyed by `apiKey + steamid64`;
`invalidateOwnedGames()` drops it when the key changes or a test runs. A
generation counter keeps an answer that was in flight during a cache clear from
repopulating the stale cache.

The Steam account context is cached only when it is proven — a real SteamID
with `steamid_known`. A failed or "account unknown" answer is not cached: it is
reused for `CONTEXT_RETRY_MS` (2 s) and then the backend is asked again, so an
early-startup failure cannot pin ownership and progress off until Steam
restarts. The cache is dropped when the client reports another signed-in
account, and the backoff is skipped when `SteamClient.User.GetCurrentUser()`
reports a signed-in SteamID that differs from the one seen when the failed
attempt began.

Identical `loadAchievementsFor` calls share one in-flight request set, keyed by
the AppID, the options that change the answer (API key, language, emulator
toggle, shortcut AppID) and the SteamID. The entry is dropped when that set
settles.

### Error model

`ApiFailure` carries a `kind`, the HTTP `status` and a short, redacted message.
The UI never guesses from the status alone.

| Kind | Cause | What the UI says |
|---|---|---|
| `auth` | Missing or rejected key | Points at the settings panel |
| `privacy` | Private profile or game details | Says the profile is private |
| `rate` | 429 | Try again later |
| `server` | 5xx | Steam is unavailable |
| `network` | Status 0, no answer | The request did not reach Steam |
| `http` | Anything else, including a broad 403 | Generic refusal; ownership decides the wording |
| `parse` | Unexpected JSON | Offers a retry |
| `no-context` | SteamID64 not found | Points at the Steam installation |
| `invalid-url` | The proxy refused the address | The link is invalid; no request was made |
| `internal` | The backend failed before Steam answered | Something inside the plugin failed |
| `not-allowed` | The whitelist blocked the request | The request is not allowed |

403 is deliberately broad: it can mean a rejected key, private details or a game
that is not in the library. The caller combines it with the owned-games result
instead of inventing a reason. The last three kinds describe the local proxy, not
an answer from Steam; the proxy's reason word never becomes user text.

## 3. Data flow

1. The router reports a page change; `core/router.ts` turns the path into an AppID.
2. `resolve.ts` maps the shortcut to a Steam AppID: manual override, exact name
   among owned games, then store search with scoring. A fresh store guess is
   verified against `appdetails` (name and type) before it is trusted, marked
   `verified` and persisted. A legacy unverified guess is re-resolved once; the
   old entry is kept if that retry fails.
3. `api.ts` asks the backend for news, the achievement schema, player progress,
   worldwide rarity and — only when the setting is on — local emulator progress.
4. The backend serves from cache or fetches, and returns the envelope.
5. `achievements-model.ts` merges the payloads; components render. The page and
   the game-page block share the same leaves, so they always look the same.

## 4. Achievements

`buildAchievements(schema, player, global, emulator?)` returns
`{ achievements, progressSource }`. The bar is drawn only when
`progressSource` is set.

| Steam player | owned | emulator | Result |
|---|---|---|---|
| success | any | any | `steam`; X/N is real, 0 is allowed |
| unavailable | false | entries > 0 | `emulator`; badge "local, not Steam" |
| unavailable | false | none | no bar; list + rarity; "not in library" |
| unavailable | true | entries > 0 | `emulator`; Steam progress unavailable |
| unavailable | true or null | none | no bar; explain auth, privacy or unknown |
| no key | any | any | local schema list when present; key prompt only when neither |

When Steam has no schema (no key, offline, a delisted game),
`loadAchievementsFor` falls back to the emulator's own
`steam_settings\achievements.json` (`core/local-schema.ts`): the definitions are
the game's, progress still comes from the store, and `progressSource` stays null
until a store proves it. The view marks the list "Local schema" so it never
looks like Steam data.

`owned === null` means unknown and is never collapsed to `false`. If
`owned === false`, `GetPlayerAchievements` is not called at all.

`Achievement.unlocked` is tri-state: `true`, `false`, or `null` when no source
proved the progress. The bar is gated on `progressSource`, so `null` is never
rendered as locked and never becomes a fake 0 of N.

Both achievements loads depend only on primitives: the right-column panel uses
`achievementsLoadKey` and the page lists the same fields in its effect, so a
display-only setting (hidden achievements, toasts, sound) or a mapping write for
another game does not refetch either view.

Ownership stays unknown when Steam withholds the library. A positive
`game_count` without a `games` list is not an empty library; only an explicit
`game_count: 0` is a visible empty one, and an empty `response` object (the
private-profile shape, no count and no list) is withheld rather than treated as
empty. `fetchOwnedGames` answers `visible: false` for both, and
`resolve.ts` turns that into `games: null`.

## 5. Local emulator stores

`read_emulator_achievements({ appid })` answers with `EmulatorProgress` as JSON.
Invalid AppIDs and missing stores answer
`{"source":"","entries":0,"earned":{},"sources":[]}`; the call never throws and
never turns "no store" into an error. The frontend treats an empty source or
`entries = 0` as unknown, not as 0/N.

| Store | Path | Parser |
|---|---|---|
| GSE (Goldberg fork) | `%APPDATA%\GSE Saves\<appid>\achievements.json` | GSE JSON |
| Goldberg | `%APPDATA%\Goldberg SteamEmu Saves\<appid>\achievements.json` | GSE JSON |
| OnlineFix | `%PUBLIC%\Documents\OnlineFix\<appid>\Stats\Achievements.ini` | INI |
| RUNE | `%PUBLIC%\Documents\Steam\RUNE\<appid>\achievements.ini` | INI |
| CODEX | `%PUBLIC%\Documents\Steam\CODEX\<appid>\achievements.ini` | INI |

Rules:

- `entries` counts every row, locked ones included, so a store with only locked
  rows is a real 0 of N.
- The newest file by modification time wins; equal timestamps break in the order
  GSE, Goldberg, OnlineFix, RUNE, CODEX. `sources` lists every store that had
  data, newest first.
- Only the AppID is read from the request. Paths are built from `%APPDATA%` and
  `%PUBLIC%`, so no free-form path and no account name reaches the reader.
- The plugin is read-only. No store file is created, changed or deleted.

GSE and Goldberg key their files by the AppID the game process saw, which for a
Steam shortcut is the shortcut AppID. The panel asks for the real AppID first and
the shortcut AppID second, and the watcher polls both.

A Unity repack keeps `steam_api64.dll` and its `steam_settings` under
`<Game>_Data\Plugins\x86_64`, so the exe folder is not where the emulator reads
them. `find_emulator_dll` resolves that layout; the schema repair, the local
schema reader and the GSE identity all use the DLL's folder. `overlay_install`
still writes `load_dlls` next to the exe because the `dxgi.dll` loader reads its
own folder, and disables GSE's experimental overlay in the DLL's
`steam_settings\configs.overlay.ini`.

### Repair

GSE/Goldberg need a schema to answer `GetAchievement`: with an empty defined
list the call returns false and the game refuses to unlock anything. The schema
is the array in `steam_settings\achievements.json` next to the emulator's
`steam_api64.dll`. That DLL is looked up next to the executable first, then in
`_storage_`, then in a sibling folder. A sibling folder is accepted only when
the exe sits in an engine bin folder (`Win64*`, `Bin`, `Binaries`, `x64`,
`_storage_`) and that folder proves ownership (`steam_emu.ini` or
`steam_settings`); a bare `steam_api64.dll` in another library folder is
ignored, so the probe answers `dllExists: false`, the repair refuses with
`no-emulator` and nothing is written. A game root's parent is the library, so a
sibling game's DLL is never adopted. KCD2's RUNE build keeps `steam_api64.dll` and `steam_emu.ini` in
`Bin\Win64Shared` while the game runs from `Bin\Win64MasterMasterSteamPGO`, and
the emulator reads its settings from the DLL's folder, not the exe's; the
`steam_emu.ini` is the ownership proof, so that layout still resolves. The
deeper Unity/Unreal search is unchanged.

The panel probes this read-only: the launch path from
`appDetailsStore.GetAppDetails`, `steam_api64.dll`, whether it looks like
GSE/Goldberg, which store folders exist for either AppID, and whether a schema
file is already present. Only when the emulator has store data but no schema does
the panel offer a fix.

The probe also reports `declaredCount` from a RUNE/CODEX
`[SteamAchievements] Count`. A zero count is not "nothing unlocked yet": the
emulator found no achievement list and will never record one, so the panel says
so and points at another crack (Goldberg/GSE) or SteamAutoCrack. A non-zero
count keeps the normal "the panel reads them once the game unlocks one" line.

Nothing is written before a confirmation that names the target file and what
stays untouched. The write creates `steam_settings\achievements.json` from the
Steam schema already loaded for the game; an existing file is never overwritten
and the AppID, saves and binaries are not touched. A missing
`steam_settings\steam_appid.txt` is added only after the schema exists and only
when it is missing: an existing schema never adds one, and an existing AppID
file is never rewritten. Deleting the schema undoes the change. The decision
(done or declined) is stored per shortcut; the settings panel can clear it.

### Migration

Moving a game from RUNE, CODEX or GSE to Goldberg moves its saves and unlocks:

| Emulator | Store |
|---|---|
| RUNE / CODEX | `%PUBLIC%\Documents\Steam\<RUNE or CODEX>\<appid>\remote\...` + `achievements.ini` |
| GSE / gbe_fork | `%APPDATA%\GSE Saves\<appid>\remote\...` + `achievements.json` |
| Official Goldberg | `%APPDATA%\Goldberg SteamEmu Saves\<appid>\remote\...` + `achievements.json` |

`overlay_migrate_saves` copies the `remote` tree into the Goldberg store;
`overlay_migrate_achievements` merges unlocked entries into its
`achievements.json`. Both back up an existing target file first and never change
the source. Both refuse with `emulator-not-goldberg` when RUNE or CODEX owns the
game: the game ignores the Goldberg store, so the copy would silently do nothing.

RUNE saves can also be tied to the emulator that wrote them. On DD2 the copied
files were rejected and the game regenerated its profile; restoring the original
`steam_api64.dll` (the `.o` backup) brought the saves back.

## 6. Unlock watch and client toast

`emulator_stamp({ appid })` stats the five fixed paths and answers the newest
file time plus its store, with the same tie-break as the progress reader. It
parses nothing, so it is cheap enough to poll once a minute.

The watcher lives in the right-column panel and runs while a shortcut page is
open. It compares the stamp with the last one; only on a change does it re-read
the store. Newly earned API names are diffed against the previous snapshot: the
first snapshot becomes the baseline, a burst of more than five names is treated
as an import, and an entry that was already earned is never announced. Unlocks
older than fifteen minutes are ignored.

New names go through `core/unlocks.ts`, which keeps one announcement per
shortcut + API name per session, catches a listener that throws, and feeds the
toast host. The host is a separate React root in the library document, so it
survives page changes and sits above the page. It queues bursts, shows one toast
at a time for five seconds, slides in from the right and opens the achievements
tab on click. The card is drawn by the plugin rather than Valve's notification
API to keep the desktop look predictable.

Since 0.9.1 the same host also renders update toasts. `core/version-watch.ts`
runs once at start and then every 30 minutes. One pass examines at most 25
records and stops after 120 seconds; records it did not reach go first in the
next pass, two shortcuts for the same Steam AppID share one SteamDB request, and
a tick that fires while a pass is running is ignored (it answers 0), so one
build is never announced twice. Within that budget it compares the `version.json`
records that have a saved build against the SteamDB feed, resolves the Steam
AppID through the mapping and emits one neutral event per newer build. The
announced build is written back only after the host accepted the event, so a
build nobody could hear is retried. The card has no gold edge — gold stays reserved for earned
achievements — and its click opens the Updates tab.

## 6a. Patch notes and versions

The Updates tab prefers SteamDB's `PatchnotesRSS` because it is the only public
source of build numbers: `core/rss.ts` parses the feed (entities, RFC-822 dates,
`build#<id>` guids, `media:thumbnail`) without a dependency and never throws on
a broken body. `frontend/core/api.ts` gains `requestRaw`, which shares the
in-flight dedup and 20 s timeout with the JSON path but hands the body back as
text. When SteamDB refuses (its edge answers a browser user agent with 403) or
is offline, the tab falls back to `ISteamNews` + `isUpdatePost` and labels the
source.

The saved version lives in `%APPDATA%\shcut-news\<appid>\version.json`:
`label` (what the player typed), `buildId` (the SteamDB build they are on),
`checkedAt` and `notifiedBuild`. `core/version.ts` compares build numbers
numerically and distinguishes `current`, `update`, `manual` and `unknown`; an
empty record is never reported as "up to date".

## 7. In-game overlay

Steam's overlay never sees emulator unlocks, so the plugin ships its own
in-process renderer. It is installed per game from the achievements panel.

- The panel copies `shortcut_news_overlay.dll` and `overlay.json` into
  `steam_settings\load_dlls` and, when the emulator has no `load_dlls` hook,
  `dxgi.dll` next to the game exe. The notification sound is **not** copied:
  the overlay reads it from the plugin data folder (see below), so one choice
  applies to every game.
- The settings panel can do both actions for every shortcut at once
  (`installOverlayEverywhere`/`removeOverlayEverywhere` in `core/overlay.ts`).
  The bulk remove sends `keepIcons: true`, so `overlay_remove` deletes the
  overlay DLL, `overlay.json` and a `dxgi.dll` the plugin placed but leaves
  `icons\` and `icons.json` for the next install. The per-game remove in the
  panel keeps its old behaviour and deletes the icons.
- The loader is used for RUNE, CODEX and the regular Goldberg build. It forwards
  all 20 system `dxgi.dll` exports — including the wide
  `DXGID3D10CreateDevice`/`DXGID3D10CreateLayeredDevice` shims — loads the
  overlay from `load_dlls` (falling back to the exe folder, because RE Engine
  copies `dxgi.dll` into `_storage_`), calls the overlay's `overlay_start`
  export right after loading and refuses to overwrite a foreign `dxgi.dll`.
  The overlay's `DllMain` only records `INSTANCE`, disables thread-library calls
  and spawns an init thread whose first statement is a
  `LoadLibraryW(kernel32)` + `FreeLibrary` gate that parks until `DllMain`
  returns. The proxy's export and that thread meet in `start_once`: a
  non-blocking claim decides the winner and the loser returns. The log line
  says `init: via loader export` or `init: via DllMain thread`.
- The overlay hooks `Present`/`Present1` as function detours from throwaway swap
  chains, so the hook is in place before the game creates its own. It never
  rewrites a swap chain vtable.
- The flip `Present` class is hooked through two possible dummy chains: a D3D12
  device, queue and flip chain first (the queue carries the
  `ExecuteCommandLists` detour), then a D3D11 `FLIP_DISCARD` dummy for the same
  class when `D3D12CreateDevice` fails. Only the D3D12 backend detours the
  queue, and a failed queue detour only logs — it no longer tears down the
  Present hook. `SHORTCUT_NEWS_NO_D3D12=1` forces the D3D11 fallback for
  testing.
- A detour's trampoline is published before the detour is enabled: `retour`
  builds it in `RawDetour::new`, the store happens before `enable()` patches
  the prologue, and the frozen threads are resumed only after both. A `Present`
  in that window would answer `E_FAIL`; a failed enable clears the store again,
  so a retry starts from the same state.
- `ThreadFreeze` reads the whole toolhelp snapshot before suspending anything,
  advances it exactly once per thread and reserves its handle list before the
  first `SuspendThread`: no thread is opened twice and nothing allocates while
  the process is frozen.
- D3D11 is drawn with Direct2D and a small shader. The renderer is dropped and
  rebuilt when the presented device differs from the cached one, or when
  `CreateRenderTargetView` or `EndDraw` answers `D2DERR_RECREATE_TARGET`,
  `DXGI_ERROR_DEVICE_REMOVED` or `DXGI_ERROR_DEVICE_RESET`; any other error
  only logs, so a transient failure cannot thrash the D2D device.
- The D3D11 path draws into the current back buffer (`GetCurrentBackBufferIndex`,
  then the present counter modulo the buffer count, then 0), which is what a
  flip-model D3D11 chain presents from.
- The D3D12 renderer borrows the device from the back buffer it is about to draw
  on (`GetDevice`) and never calls `D3D12CreateDevice`; it learns the game's own
  direct queue from an `ExecuteCommandLists` detour and submits one command
  list per frame to that queue. Captured queues are owned COM references — at
  most eight, deduplicated — released when the device changes (detected from
  the back buffer) or a draw fails, and a table with no acceptable queue is
  cleared before the next attempt. A queue that reports another device is never
  used.
  No second render device, no second queue, no fence wait on the present thread.
- The DLL compares `exe` in `overlay.json` with the host process and stops on a
  mismatch, so a shared `load_dlls` folder cannot hook the wrong game.
- `overlay_test` bumps `testSeq`; the renderer shows a test toast only when the
  sequence rises, so repeated tests work and a stale value never replays.

Deep detail — queue capture, barriers, device rebuilds, the `IASetPrimitiveTopology`
trap — is in [DEVELOPMENT.md](DEVELOPMENT.md).

### Achievement art

With an API key the panel calls `overlay_icons`, which writes
`load_dlls\icons.json` with Steam CDN URLs (https, Steam hosts only, up to 500
entries). Each entry also carries the achievement's `displayName` and
`description`; when the game has no `steam_settings\achievements.json`,
`state::schema_entry` falls back to them, so the toast never shows the raw API
name. `overlay_install` also writes `schemaPath` into `overlay.json` — the
emulator's own `achievements.json` (a Unity repack keeps it under
`_Data\Plugins\x86_64\steam_settings`), which the overlay reads first; the
loader's parent is the fallback. At startup the overlay downloads missing
images through WinINet into `load_dlls\icons\<apiname>.<ext>` with a signature
check, a 1 MB cap and 8 s timeouts. `state::icon_for` tries the schema first and
then the cache. Schema icon paths are untrusted: only a plain relative path that
canonicalises inside `steam_settings` is used, while absolute paths, `..`
components, drive prefixes and UNC paths are refused and logged once per
distinct value (at most eight lines); the CDN cache is then the fallback. The
watcher re-checks the manifest every ~5 s, so a sync during play is picked up
without a restart. Without a key or offline the gray placeholder stays. The
client toast skips its sound when the overlay is installed
(`UnlockEvent.overlay`): the overlay plays the same file, so an unlock is heard
once.

## 8. Where the plugin hooks into Steam

| Hook | Purpose | Fallback |
|---|---|---|
| `MainWindowBrowserManager.m_lastLocation` + `finished-request` | Know which game page is open | Card stays hidden |
| `Millennium.AddWindowCreateHook` | Reach the library document, `SP Desktop*` | Main document after 5 s |
| `routerHook.addRoute` | The `/shortcut-news` page | Panel still opens |
| `definePlugin` | Millennium plugin panel | None |
| `SP_REACTDOM.createRoot` | Mount the block into the library document | Floating card |

Millennium's global components did not render inside the library window on the
tested client, which is why the block is mounted by hand the same way
steam-easygrid mounts its buttons.

## 9. Storage

| localStorage key | Contents |
|---|---|
| `steam-shortcut-news.config` | API key, language, matching toggle, hidden achievements, emulator toggle, unlock toasts toggle |
| `steam-shortcut-news.mapping` | Shortcut AppID → Steam AppID, with source, confirmation and `verified` |
| `steam-shortcut-news.open-appid` | Card/side panel → page shortcut selection |
| `steam-shortcut-news.open-tab` | Card/side panel → page tab selection |
| `steam-shortcut-news.card-collapsed` | Floating card state |
| `steam-shortcut-news.debug` | `1` turns on debug logging |
| `steam-shortcut-news.emulator-fixes` | Per-shortcut schema decision: `done` or `declined` |
| `steam-shortcut-news.seen-news` | Newest news post seen per shortcut AppID (#94); the News tab badge clears when the tab is open |

Both stores are sanitised on read: unknown fields are dropped, wrong types fall
back to defaults, and mapping entries without a usable AppID are discarded. Old
0.1.0 mappings stay valid and read as unverified.

### Plugin data folder

`backend/data.lua` owns `%APPDATA%\shcut-news` — data that must survive a
game reinstall and must not live inside the game folder:

```text
%APPDATA%\shcut-news\
├─ sound.json            { selected: "<file name>" } — the active notification sound
├─ sounds\               the library: bundled presets + any .wav the player drops in
├─ installs.json         appid -> { exePath, loadDir, updated }
└─ <appid>\
   ├─ achievements.json  earned map in Goldberg's format (backup and display)
   ├─ meta.json          { name, appid, steamAppId, updated, entries }
   └─ version.json       label, buildId, checkedAt, notifiedBuild
```

JSON writes are staged, not atomic: `write_json` writes `<name>.tmp` next to
the target and `replace_file` renames it into place, and only once the
temporary's own write and close both reported success. When `os.rename` cannot
replace the file (the Windows CRT refuses), the old file is renamed to
`<name>.old`, the temporary is renamed into place, and `.old` is dropped only
after that rename succeeded. If the second rename fails the old file is
restored; if that restore also fails, or the process stops between the two
renames, the target is missing and the previous bytes are parked in
`<name>.old`. The target comes back on the next successful write, but the
stale `.old` copy is not removed automatically. The old file is never deleted
before the temporary lands, so a failed write does not destroy the previous
bytes — it can still leave the target path empty.

The achievement store has its own atomic write (`emulators.write_earned`): the
JSON bytes go to `<store>.tmp`, the handle's `write` and `close` results and the
temporary's size must all prove the bytes, then the old store is moved to
`<store>.old` and the temporary renamed into place. A failed rename puts `.old`
back; only a restore that also fails leaves the previous bytes parked in `.old`.
A failed temporary write never touches the store.

A game folder is listed through `fs.list_recursive` when the build has it. The
fallback walks the shared `GAME_FILES` list — `meta.json`,
`achievements.json`, `icons.json`, `overlay.json` and `version.json` — so a
folder that holds only a saved version still counts as a real game folder and is
not pruned.

Nothing here is duplicated in a game folder. The overlay reads `sound.json` and
plays `sounds\<selected>` (falling back to `sounds\default.wav`) directly, so
changing the sound needs no reinstall and no per-game copy. The icon manifest,
the icon cache and `overlay.json` live only in `load_dlls`; the panel re-syncs
the art from Steam when it opens a game, so a mirror would only be stale data.

The folder is a backup and a display source, never the file an emulator reads:
the schema the game needs stays in `steam_settings\achievements.json`. When
every emulator store is empty, `read_emulator_achievements` answers from
`achievements.json` with `source: "plugin"` and `cached: true`, so the panel can
show the last known progress and `data_restore` can write it back into the
Goldberg store. Removing the overlay never deletes this folder, and empty game
folders are pruned automatically.

## 10. Security and privacy

- The API key lives unencrypted in the Steam client's localStorage and is only
  sent to `api.steampowered.com` through the plugin's own backend.
- The whitelist refuses every other host before a request is made; binary
  downloads never go through `http.get` (Millennium transports the body as JSON).
- No secret is logged: `key`, `access_token` and `token` are redacted from
  messages and error strings, and a cache key stores only a non-reversible
  fingerprint of the key.
- The plugin never writes into Steam's database and never ships or replaces
  `steam_api64.dll` or an emulator's DLLs. The only files it may create are
  `steam_settings\achievements.json` (and, only while creating it, a missing
  `steam_settings\steam_appid.txt`), files under `steam_settings\load_dlls`,
  one `dxgi.dll` next to a game exe (only when the emulator has no `load_dlls`)
  and its own `%APPDATA%\shcut-news\` — each after an explicit confirmation.
  For GSE it also edits an existing `steam_settings\configs.overlay.ini` to set
  `enable_experimental_overlay=0`; a failed edit fails the install with
  `write-failed`.
- The custom sound is validated before it is stored: `RIFF`/`WAVE` header, at
  most 2 MB, and the original name is sanitised. It is copied byte for byte,
  never through the UTF-8 text helpers.
