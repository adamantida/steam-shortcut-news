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
- An honest achievements model: Steam progress is used only when Steam actually answered, a local emulator store can supply it once 0.3.0 lands, and otherwise the list and the worldwide rarity are shown without a bar. A missing key, a private profile and an empty list are separate states.
- Placement: one watcher for the client, a pure candidate predicate based on layout metrics rather than Steam's hashed class names, a borrowed, CSS-marked host that is given back to Steam on dismount, and a floating card after three misses without a placeholder.
- Settings: language, save-and-test for the API key, cache reset, rescan of the shortcut list and per-game AppID overrides. Config and mappings are sanitised on read and subscribe the UI to changes.
- Tests and CI: `tests/core.test.mjs` for the pure frontend core under Node 24, `tests/lua/run.lua` for backend syntax and whitelist rules under LuaJIT, and a workflow that runs both, type checks and builds the package.

## 0.3.0: achievements from local emulator stores

Steam keeps achievements per AppID on its own servers and a non-Steam shortcut has none, so the plugin can only read them from somewhere else. This is the same approach Hydra Launcher and Achievement Watcher use: they do not push anything into Steam, they read the files that a Steam API emulator writes while the game runs.

The emulator sits next to the game as `steam_api64.dll` and records every `SetAchievement` call. The plugin reads that record and shows it in the Steam UI. Nothing is written back.

Stores worth reading, with the formats checked on a real machine:

| Store | Path | Format |
|---|---|---|
| GSE (Goldberg fork) | `%APPDATA%\GSE Saves\<appid>\achievements.json` | `{"<apiname>": {"earned": true, "earned_time": 1700000000}}` |
| Goldberg | `%APPDATA%\Goldberg SteamEmu Saves\<appid>\achievements.json` | same |
| CODEX | `%PUBLIC%\Documents\Steam\CODEX\<appid>\achievements.ini` | ini section per achievement |
| RUNE | `%PUBLIC%\Documents\Steam\RUNE\<appid>\achievements.ini` | ini section per achievement |
| OnlineFix | `%PUBLIC%\Documents\OnlineFix\<appid>\Stats` | proprietary stats file |

Design:

1. The backend gains `read_emulator_achievements({ appid })`. It looks at every store above, picks the newest file per AppID, caches the answer for 10 seconds, and returns `EmulatorProgress` as JSON: `{"source": "gse", "entries": 12, "earned": {"<apiname>": {"earned": true, "time": 1700000000}}}`. Missing stores return `{"source": null, ...}`, never an error.
2. The frontend merges that with the schema from the Steam Web API, so names, descriptions and icons still come from Steam and `unlocked` and `unlockTime` can come from the emulator. `buildAchievements` only needs its optional fourth argument.
3. Rarity is unchanged: it already comes from `GetGlobalAchievementPercentagesForApp`.
4. Later in the wave: watch the file while the game runs (poll the modification time once a minute) and show a Steam-style toast on a new unlock.

The "Read local emulator stores" setting already exists in 0.2.0 and is stored but inactive; 0.3.0 wires it up.

Limits to state in the UI:

- Works only when the copy actually uses an emulator. Retail, GOG and Epic builds of the same game do not write these files, so a GOG build gets no personal progress even if the game is in the Steam library.
- The plugin never writes into Steam's database and never ships or replaces `steam_api64.dll`. Deploying an emulator is the user's business, and it is also where anti-cheat and antivirus problems come from.
- The AppID still has to match the store copy, which the existing matching already provides.

Rough effort: reading the stores is a day, the merge is a couple of hours, the toast watcher is another day, plus one adapter per new store family.

## Later

### Store media

Screenshots and trailers from the store page, shown under the news block. Deferred; the news thumbnails cover the visual part for now.

### Translations

The plugin UI is English only. Strings to a small dictionary, Russian first.

### Smaller items

- Unread marker for news that appeared since the last visit.
- A shelf on the Home page with the latest news across every shortcut.
- Achievements panel in the right column of the game page, where a real game has it, instead of the strip inside the news block.
- Cover the case where the store search picks the wrong game: the block already allows a manual AppID, it deserves a nicer confirmation prompt.
- Fake-document tests for the DOM placement helpers (finding, marking, restoring the placeholder).
