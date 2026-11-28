# Shortcut News

Shortcut News is a [Millennium](https://github.com/SteamClientHomebrew/Millennium) plugin for the Steam desktop client. It adds news, update announcements and achievements to the non-Steam shortcuts in your library.

A shortcut added through "Add a Non-Steam Game" gets a library tile and nothing else: no store page, no news feed, no achievements. The plugin looks the game up on Steam and shows the data the real store page would have.

## Status

Work in progress, nothing has been released yet. The Lua backend proxy and the news page with its News and Updates tabs are in place. The settings panel and the achievements tab are still being finished, so treat the rest of this file as the intended behaviour.

## The two features

News and achievements look similar but follow different rules, so it is worth being precise.

### News and update announcements

**News are public.** Any game that exists on Steam has them, and having a Steam account is enough. The game does not have to be owned, bought or even in the library.

The plugin shows:

- **News**: the recent posts from the game's Steam news feed, newest first, with date, source and a plain-text preview. Open sends the post to your browser.
- **Updates**: the same feed filtered down to posts that look like update announcements, patch notes or changelogs.

### Achievements

**Ownership only matters for achievements.** Steam stores your unlocks only for games in the library, so for games you own the plugin shows your progress, and for the rest it lists the achievements with their worldwide rarity.

- For a game you own: every achievement with its icon, description, unlocked state and unlock time.
- For a game that is not in the library: the full achievement list with the global unlock percentage of each one. There is no personal progress to show because Steam keeps none for games you do not own.

Achievements need a free Steam Web API key, see [Configuration](#configuration). News do not.

## Requirements

- Windows.
- Millennium 3.x.
- The Steam desktop client, logged in.

To build from source you also need:

- Node.js 22 or newer.
- pnpm.

## Build

From the repository root:

```bash
pnpm install
pnpm run dev     # development build
pnpm run build   # production build
pnpm run typecheck
```

Both builds write `.millennium/Dist/index.js`, which is the file Steam loads. The `.millennium/` folder is generated and not tracked by git.

## Install

The quick way is the install script. It builds the plugin and copies it into your Steam folder:

```powershell
.\install.cmd
```

Or, from a PowerShell prompt:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\install.ps1
```

Steam must be closed. If it is running the script stops and asks you to quit Steam; add `-Force` to copy the files anyway. Steam lives in `C:\Program Files (x86)\Steam` by default. If yours is somewhere else:

```powershell
.\install.cmd -SteamPath 'D:\Steam'
```

The script runs `pnpm install` and `pnpm run build`, then replaces `<Steam>\millennium\plugins\steam-shortcut-news` with a fresh copy of `plugin.json`, `backend/`, `.millennium/`, `README.md` and `LICENSE`. It does not copy `node_modules`, `.git` or `frontend/`.

### Manual install

1. Build the plugin with `pnpm install` and `pnpm run build`.
2. Create the folder `<Steam>\millennium\plugins\steam-shortcut-news`.
3. Copy `plugin.json`, `backend/` and `.millennium/` from the repository into that folder. `README.md` and `LICENSE` are optional.
4. Restart Steam.

After the restart the Shortcut News panel appears under Millennium. Open it to change the settings and to open the news page.

## Configuration

Open the Shortcut News panel in Steam settings.

| Setting | What it does |
| --- | --- |
| Steam Web API key | Only needed for achievements. News work without it. |
| Language | Steam language name used for news, achievement text and the store search. Defaults to `english`. |
| Find games on Steam automatically | Search the store when a shortcut has no match yet. Turn it off to match every game by hand. |
| Reveal hidden achievements | Show the description of secret achievements before they are unlocked. |

The buttons at the bottom of the panel clear the response cache, reset every stored game match, or restore the defaults.

### Steam Web API key

1. Open https://steamcommunity.com/dev/apikey and sign in with the account you use in Steam.
2. Register a key. Steam uses the domain name only to identify the key.
3. Paste the key into the plugin settings.

The key is stored locally by the Steam client and sent only to `api.steampowered.com`, through the plugin's own backend. It never reaches the log and no third party server is involved. Steam allows 100,000 API calls per key per day; the plugin caches responses, so normal use stays far below that.

## How shortcuts are matched to Steam games

A shortcut only carries its name, so the plugin has to find the Steam app that name belongs to.

1. A manual match always wins. If a shortcut has a stored AppID, the plugin uses it and does not search.
2. With automatic matching on, the plugin first looks through the games on your account (this needs the API key) and accepts a game whose name normalizes to the same string as the shortcut.
3. Otherwise it searches the Steam store with the shortcut name and the configured language.
4. Store results are scored against the shortcut name after normalization: lowercase, trademark symbols dropped, `&` read as `and`, apostrophes removed, punctuation turned into spaces. An exact match scores 100, a prefix 80, a substring 60, shared words up to 50.
5. Entries that look like demos, playtests, beta builds, soundtracks, art books, season passes, DLC or supporter packs lose 45 points, and results that are not a plain app are skipped. The best result is accepted only if it still scores at least 60.
6. The accepted match is stored locally for that shortcut and reused.

Automatic matching is a guess and it can guess wrong, especially with localized titles, remakes, editions and fan patches. Every shortcut has a **Set AppID** button on the news page: enter the numeric AppID or paste a store link, and the plugin extracts the number and uses it from then on. **Clear** removes the stored match and lets the automatic search run again.

## Known limitations

- **Early software.** The plugin is not released and parts of it are still being written. Expect missing features and rough edges.
- **Windows only.** The installer and the local paths the backend reads are written for Windows.
- **Name matching is a guess.** A shortcut called "Skyrim" can resolve to the Special Edition when you meant the original; use Set AppID. Shortcuts with fan translations, repacks or emulator prefixes usually need a manual match.
- **The store search is not a lookup.** The plugin cannot inspect the executable, only the shortcut name, and it searches the store rather than the full app list.
- **News come from the developer.** If a game has no Steam announcements, or its posts are not tagged as updates, the News and Updates tabs stay empty. There is nothing the plugin can do about that.
- **Achievements need the key and public game details.** Without a key there is nothing to show. If your profile or game details are private, Steam returns no player data.
- **No progress for games you do not own.** Steam stores unlocks only for games in the library, so those games only get the achievement list with worldwide rarity.
- **Only shortcuts that exist in the library are listed.** The page does not browse arbitrary games.
- **The cache lives in memory.** Clearing it or restarting Steam forces the next request to go to Steam again.

## Project layout

```
plugin.json                  Millennium manifest: name, version, backend type
backend/
  main.lua                   backend entry point and callable functions
  steam.lua                  Steam Web API proxy with an endpoint whitelist and TTL cache
frontend/
  index.tsx                  plugin entry, settings panel, route registration
  page.tsx                   news page: shortcut list, tabs, manual AppID editor
  news.tsx                   news cards and the update-post filter
  settings.tsx               settings panel controls
  library.ts                 finds non-Steam shortcuts in the Steam library
  api.ts                     talks to the Steam Web API through the backend
  steam.ts                   types, name normalization and match scoring
  store.ts                   local settings, stored matches, language detection
.github/workflows/build.yml  CI: typecheck, build, artifact and release
install.ps1                  Windows installer
install.cmd                  double-click wrapper around install.ps1
```

Generated at build time and ignored by git: `.millennium/` and `node_modules/`.

## License

MIT, see [LICENSE](LICENSE). Copyright (c) 2026 adamantida.

Shortcut News is an unofficial community plugin. It is not affiliated with or endorsed by Valve or the Millennium project.
