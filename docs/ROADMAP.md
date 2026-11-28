# Roadmap

## Done

- Lua backend that proxies the Steam Web API with a whitelist and a TTL cache.
- Name to AppID matching: manual override, owned games, store search with scoring.
- News page (`/shortcut-news`) with News and Updates tabs.
- News block inside the game page of a shortcut, replacing the "some information is missing" box.
- Achievements from the Steam Web API: list, rarity, unlock state, hidden entries, progress bar.

## Next

### 1. Achievements from local emulator stores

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

1. Backend gains `read_emulator_achievements(appid)`. It looks at every store above, returns the first one that has data as JSON: `{"source": "gse", "achievements": {"<apiname>": {"earned": true, "time": 1700000000}}}`.
2. The frontend merges that with the schema from the Steam Web API, so names, descriptions and icons still come from Steam, and `unlocked` and `unlockTime` come from the emulator. The existing `buildAchievements` only needs an optional fourth argument.
3. Rarity is unchanged, it already comes from `GetGlobalAchievementPercentagesForApp`.
4. Roadmap item for later: watch the file while the game runs (poll modification time once a minute) and show a Steam style toast on a new unlock.

Limits to state in the UI:

- Works only when the copy actually uses an emulator. Retail, GOG and Epic builds of the same game do not write these files, so a GOG build gets no personal progress even if the game is in the Steam library.
- The plugin never writes into Steam's database and never ships or replaces `steam_api64.dll`. Deploying an emulator is the user's business, and it is also where anti-cheat and antivirus problems come from.
- AppID still has to match the store copy, which the existing matching already provides.

Rough effort: reading the four stores is a day, the merge is a couple of hours, the toast watcher is another day, plus one adapter per new store family.

### 2. Store media

Screenshots and trailers from the store page, shown under the news block. Deferred, the news thumbnails cover the visual part for now.

### 3. Translations

The plugin UI is English only. Strings to a small dictionary, Russian first.

### 4. Smaller items

- Unread marker for news that appeared since the last visit.
- A shelf on the Home page with the latest news across every shortcut.
- Achievements panel in the right column of the game page, where a real game has it, instead of the strip inside the news block.
- Cover the case where the store search picks the wrong game: the block already allows a manual AppID, it deserves a nicer confirmation prompt.
