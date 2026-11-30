# Shortcut News

A [Millennium](https://github.com/SteamClientHomebrew/Millennium) plugin for the Steam desktop client. It gives non-Steam shortcuts the part of a game page they normally lack: news, update announcements and achievements.

A shortcut added through "Add a Non-Steam Game" gets a tile and an empty dashed box where Steam would show news. The plugin looks the game up on Steam, fills that box, and keeps it there while Steam re-renders the page.

## Features

- **News** on the game page of a shortcut, with dates, feed labels and a thumbnail when the feed provides one, placed inside the dashed placeholder Steam leaves for a missing game page.
- **Updates** that keeps only patch notes, hotfixes and changelogs. Ordinary announcements stay in the News tab.
- **Achievements**: a right-column panel on the game page shaped like Steam's own (summary, progress, featured unlock, icon rows) plus the full list on the plugin page. The compact strip remains only as a fallback when the right column cannot be found.
- **Honest states**: a missing API key, a private profile, a rate limit or an empty feed is shown as what it is. The plugin never invents a "0 of N" progress bar when Steam did not give it progress.
- **Local emulator progress**: when the copy runs on GSE, Goldberg, RUNE, CODEX or OnlineFix, the plugin reads that store and shows read-only progress with a "local, not Steam" badge. It never writes to those files, and it only uses them when the store actually has entries for this game.
- **Live unlock toasts**: while a shortcut page is open, the plugin checks the newest local emulator file once a minute and shows a Steam-style toast when a new achievement is earned. Read-only, like the progress itself. The toast appears in the Steam client window.
- **Emulator repair, with consent**: when GSE or Goldberg has this game's saves but no achievement list, the panel explains why achievements are not recorded and offers to create `steam_settings\achievements.json` from the Steam schema. It asks first, writes only that file, and never changes the AppID, saves or game binaries.
- **In-game notifications**: the plugin ships a small Rust overlay that hooks the game's D3D11 Present call and draws Steam-style achievement popups over the game. It is installed per game from the achievements panel. When the emulator has Goldberg's `load_dlls` hook (the experimental build), the DLL is loaded from `steam_settings\load_dlls`; every other emulator (RUNE, CODEX, the regular Goldberg build) gets a small `dxgi.dll` proxy next to the game exe that loads the same DLL. The panel never replaces `steam_api64.dll` or the emulator's own files and never overwrites an existing `dxgi.dll`. Achievement art comes from the Steam CDN: with an API key the panel stores the icon URLs and the overlay downloads and caches the images in `steam_settings\load_dlls\icons`, so a clean game launch still draws the real icon; the overlay re-checks that list every few seconds, so icons synced while the game is running appear without a restart. Long names and descriptions are wrapped and trimmed with an ellipsis inside the toast. DX12 and Vulkan games keep the client-window toast: the DLL checks for D3D12 markers, stays inert and never creates a D3D11 device there, so a DX12 + REFramework game no longer crashes. Off until enabled.
- **Emulator switch with your progress**: after moving a game from RUNE, CODEX or GSE to Goldberg, the panel offers to copy the old `remote` saves and merge the old unlocked achievements into `Goldberg SteamEmu Saves\<appid>`. Every overwritten file is backed up first and the old store is never changed. RUNE saves can be tied to the emulator that wrote them: if the game still starts fresh, restore the original `steam_api64.dll` (the `.o` backup). The overlay cannot help a DX12 game anyway.
- **Verified matching**: manual AppID first, then an exact match among owned games, then the store search with scoring. A store guess is checked against the store's own app details before it is trusted, and a wrong guess can be corrected per game.
- **Settings** panel: Web API key with a save-and-test action, language, automatic matching, hidden achievements, emulator progress, cache reset and reset actions. The full page adds a shortcut rescan and per-game AppID overrides.

## Good to know

News are public. Any game that exists on Steam has them, and a registered Steam account is enough. The game does not have to be owned or even in the library.

Ownership only matters for achievements. Steam stores your unlocks only for games in your library, so owned games show your progress and everything else shows the achievement list with its worldwide rarity and an explanation of why there is no progress bar.

A local emulator store can supply that same progress for a game that is not in your library at all, because those files live next to the game rather than in your Steam account.

## Requirements

- Windows
- Millennium 3.x
- Steam desktop client
- A free Steam Web API key for achievements, from <https://steamcommunity.com/dev/apikey>

## Install

    git clone https://github.com/adamantida/steam-shortcut-news
    cd steam-shortcut-news
    install.cmd

The installer runs `pnpm install`, `pnpm run build`, copies the plugin into `millennium/plugins/steam-shortcut-news` and asks for a Steam restart. To install by hand, copy `plugin.json`, `backend\` and `.millennium\` into `millennium/plugins/steam-shortcut-news` and restart Steam. Options are in [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md).

## Configuration

| Setting | What it does | Default |
|---|---|---|
| Web API key | Authenticates the achievement requests. "Save and test" checks it against your own library. | empty |
| Language | Language for news, achievement text and store search. | client language, else English |
| Automatic matching | Resolve a shortcut name to an AppID without asking. | on |
| Hidden achievements | Show achievements Steam hides behind a spoiler. | off |
| Read local emulator stores | Read achievement progress from GSE, Goldberg, RUNE, CODEX and OnlineFix files. Read-only; never writes to them. | on |
| Achievement toasts | Show a Steam-style toast when a watched emulator store earns an achievement while the shortcut page is open. | on |
| Clear cache | Drops the backend HTTP cache and the resolver's in-memory caches. | - |
| Reset emulator fixes | Forgets the per-game "create the achievement list" decisions so the panel can ask again. | - |
| Reset game matches | Forgets every stored shortcut to AppID mapping. | - |
| Reset settings | Restores the defaults above. | - |

Per-game overrides live on the full page: any shortcut can be pointed at a Steam AppID by hand, with a warning when the AppID is a DLC or a non-game app.

The API key is kept in the Steam client's localStorage, the same place steam-easygrid keeps its SteamGridDB key. It is only ever sent to `api.steampowered.com`, through the plugin's own Lua backend, which strips the key from cache keys and log lines.

## Limitations

- Achievements need the Web API key. Steam progress additionally needs the game in the Steam library; local emulator progress does not.
- Local emulator progress only exists when the copy actually uses an emulator. Retail, GOG and Epic builds of the same game do not write those files, so they get no personal progress even if the game is in the Steam library.
- The shortcut's AppID has to match the store copy the emulator wrote for; the plugin does not guess from file names.
- Automatic matching treats a lone `X`, `V` or `I` as part of the title, not as a sequel number: "Mega Man X" will not auto-match "Mega Man 10", and a title written with a single-letter sequel needs the AppID by hand.
- The plugin never writes into Steam's database and never ships or replaces `steam_api64.dll` or an emulator's own DLLs. Files it can create, each after an explicit confirmation in the panel, are `steam_settings\achievements.json` (the achievement list), the overlay files under `steam_settings\load_dlls`, and — only for emulators without `load_dlls` — a `dxgi.dll` proxy next to the game exe. When the old GSE overlay is enabled, installing the new one flips its one key back to 0.
- The in-game overlay loads through the emulator when it can: the experimental Goldberg build has a `load_dlls` hook, the regular build does not. For RUNE, CODEX and the regular Goldberg build the panel installs a `dxgi.dll` proxy instead; Windows loads it before the renderer starts, it forwards every system dxgi export and loads the overlay DLL. It is 64-bit only and refuses to overwrite a foreign `dxgi.dll` (ReShade and similar). The plugin never replaces `steam_api64.dll`.
- The in-game renderer is D3D11-only. DX12 and Vulkan games, including Dragon's Dogma 2, keep the Steam-client toast instead of an in-game popup: the DLL checks the game folder for `D3D12\D3D12Core.dll`, `D3D12Core.dll` or `d3d12.dll`, also probes the loaded modules for up to 15 seconds, and stays completely inert there, so it never creates a D3D11 device or a Present hook that could fight REFramework's DX12 hook.
- `gbe_fork` (Detanup01) is newer than the official experimental build and its experimental DLL does have `load_dlls`, but it stores saves in `%APPDATA%\GSE Saves`; the panel reads both stores. RUNE keeps the genuine Valve `steam_api64.dll` and substitutes `Steam\steamclient64.dll`, so it has no `load_dlls` at all — that is why the panel installs the `dxgi.dll` proxy for it.
- Store screenshots and trailers are not shown yet.
- If Steam changes the app page layout, the block falls back to a floating card in the corner.
- Live unlock toasts need the shortcut page to be open and the local emulator file to change; they show in the Steam client window. The in-game toast is drawn by the bundled overlay; without it, the client toast is the fallback. Steam progress is never polled in real time.

## Development

    pnpm install
    pnpm test          # pure frontend core under Node 24
    pnpm test:lua      # Lua backend: syntax, whitelist and emulator parsers
    pnpm run typecheck
    pnpm run build

No Steam client is needed for the tests. See [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md).

## Documentation

- [Architecture](docs/ARCHITECTURE.md): modules, data flow, caches, where the plugin hooks into Steam.
- [Development](docs/DEVELOPMENT.md): toolchain, tests, build, install, debugging.
- [Roadmap](docs/ROADMAP.md): what is done and what is planned.

## License

MIT, see [LICENSE](LICENSE).
