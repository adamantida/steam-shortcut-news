<p align="center">
  <img src="./assets/readme/hero.svg" width="100%" alt="Shortcut News — a Millennium plugin that fills a non-Steam shortcut's game page with news and achievements and draws in-game toasts">
</p>

<p align="center">
  <a href="https://github.com/adamantida/steam-shortcut-news/releases"><img src="https://img.shields.io/badge/release-0.9.34-e4a74a?style=flat-square" alt="Release 0.9.34"></a>
  <a href="https://github.com/adamantida/steam-shortcut-news/blob/main/LICENSE"><img src="https://img.shields.io/badge/license-MIT-e4a74a?style=flat-square" alt="License MIT"></a>
  <img src="https://img.shields.io/badge/platform-Windows-141414?style=flat-square" alt="Platform Windows">
  <img src="https://img.shields.io/badge/Millennium-3.x-8f8f8f?style=flat-square" alt="Millennium 3.x">
</p>

**Shortcut News** gives non-Steam shortcuts the game page Steam never built for them: news, update notes, achievements and native achievement toasts — in the Steam client and inside the game.

A shortcut added with "Add a Non-Steam Game" gets a tile and a dashed box where Steam would show news. The plugin looks the game up on Steam, fills that box, and keeps it filled while Steam re-renders the page.

## What you get

- **A game page that feels native.** News in the Steam store's own design: one date header per day, each post with its own picture, a "НОВОСТЬ" label and a two-line preview. Updates are a separate row with a wrench, the "SMALL UPDATE OR CHANGELOG" label and the build number. The page and the small card on the game page share the same rows, and the card's Updates tab carries the same "update available" dot and banner as the page.
- **Unread news.** A post that appeared since your last visit carries a dot on the News tab and on its row; opening the tab clears it.
- **A shelf on the home page.** The library home page gets one row with the newest post of each matched shortcut. It hides itself when nothing has news.
- **A game page that stays Steam-like.** The right column keeps Steam's compact scheme: a summary with the rare count and progress, one featured unlock with its date and time, earned and locked icon rows with `+N`, and "Мои достижения". Overlay and migration actions live in a collapsed "Служебное" block with a gold dot when something needs attention.
- **A full page that feels like a store page.** A searchable shortcut sidebar, a hero header with the game's Steam art, cover, AppID and live achievement stats, segmented tabs, and one panel for news, updates and achievements. The full list groups earned and locked, filters, sorts and searches; rare rows glow gold with an animated border and a hover shimmer.
- **Achievements, honestly.** A missing key, a private profile or a game that is not owned is shown as what it is; the plugin never invents a progress bar.
- **Local emulator progress.** When the copy runs on GSE, Goldberg, RUNE, CODEX or OnlineFix, the plugin reads that store and shows read-only progress with a "local, not Steam" badge. It only uses a store that actually has entries for this game.
- **Toasts that follow you into the game.** The bundled Rust overlay hooks `Present` in D3D11 and D3D12 games and draws a Steam-style popup with real achievement art from the Steam CDN. Vulkan games keep the client toast until the 0.10.0 layer. Первое достижение тоже приходит уведомлением: если эмулятор создаёт стор при первом анлоке, запись считается новой, а не историей.
- **Repair and migration, with consent.** If the emulator has saves but no achievement list, the panel offers to create `steam_settings\achievements.json`. Moving from RUNE, CODEX or GSE to Goldberg offers to copy saves and merge unlocks. Every write is explained first; migrations back up every overwritten file. `steam_api64.dll` and saves are never touched. A sibling folder must prove it owns the emulator DLL (`steam_emu.ini` or `steam_settings`); a bare `steam_api64.dll` in another library folder is reported as no emulator instead of being repaired.
- **Verified matching.** Manual AppID first, then an exact match among owned games, then a store search that is checked against the store's own app details before it is trusted. A manual AppID shows the matched name, header art and AppID before saving, with a one-click "that is not my game" that keeps the editor open.

## See it in Steam

<p align="center">
  <img src="./assets/readme/game-page.jpg" width="100%" alt="County of Fortune, a non-Steam shortcut: the dashed placeholder is filled with news and the right column shows achievements read from GSE">
</p>

<p align="center"><em>County of Fortune, a non-Steam shortcut. Steam's dashed placeholder now holds the news, and the right column reads the game's achievements from GSE — labelled local, not Steam.</em></p>

<p align="center">
  <img src="./assets/readme/in-game-toast.jpg" width="100%" alt="The same game in D3D11: the Rust overlay draws an achievement toast over the game's main menu with real achievement art">
</p>

<p align="center"><em>The same game in D3D11. The overlay draws the unlock toast over the game itself, with the achievement art downloaded from the Steam CDN.</em></p>

<p align="center">
  <img src="./assets/readme/in-game-toast-goldberg.jpg" width="100%" alt="Cat Mail Co. on Goldberg: the same overlay toast, this time reading the unlock from the Goldberg store">
</p>

<p align="center"><em>Cat Mail Co. on Goldberg. The same overlay and the same card — this unlock was read from a different emulator store.</em></p>

## How it works

<p align="center">
  <img src="./assets/readme/architecture.svg" width="100%" alt="Three steps: match the shortcut to a Steam AppID, read Steam and local emulator data, then show it on the page and in toasts">
</p>

The Lua backend proxies a small Steam Web API whitelist with a TTL cache and reads emulator stores without writing to them. The React bundle mounts the news block into the dashed placeholder and the achievements panel into the right column. The Rust overlay is installed per game and loaded either through Goldberg's `load_dlls` hook or through the bundled `dxgi.dll` proxy. Details in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Install

**Requirements:** Windows, the Steam desktop client, [Millennium](https://steambrew.app) 3.x, and a free [Steam Web API key](https://steamcommunity.com/dev/apikey) for achievements.

There are two parts — the Steam client plugin and the in-game overlay. The release zip ships both; a fresh clone only gives you the first.

- **The Steam client plugin.** Download the release zip from the [releases page](https://github.com/adamantida/steam-shortcut-news/releases), extract the `steam-shortcut-news\` folder into `millennium\plugins\` and restart Steam. The game page, news, achievements and the client-window toast work.
- **The in-game overlay.** It needs `overlay\shortcut_news_overlay.dll` and `overlay\dxgi.dll` in the installed plugin folder, then one click per game in the panel. The release zip ships both DLLs. A git clone does not: they are build output and are gitignored, and `install.cmd` skips `overlay\` when they are missing. To get the overlay from source, build them first:

```bash
git clone https://github.com/adamantida/steam-shortcut-news
cd steam-shortcut-news
cargo build --workspace --manifest-path overlay/Cargo.toml --release
cp overlay/target/release/{shortcut_news_overlay,dxgi}.dll overlay/
install.cmd
```

Without those two files the plugin still installs, but only the Steam-window toast works; the installer names the file it skipped.

The installer runs `pnpm install --frozen-lockfile`, builds the bundle, stages it in `%TEMP%` and swaps it into `millennium/plugins/steam-shortcut-news` with two renames on the Steam volume. Before the swap it copies the previous install to `%APPDATA%\shcut-news\backup\<version>`; a failed swap restores the install from the `.scn-old` rollback folder (or from that copy) and removes the working copies. It refuses to start when `millennium/plugins` already holds more than one `steam-shortcut-news*` folder, because two copies make Steam fail to start.

`install.cmd -DryRun` prints every path and action without changing anything. A Steam restart is required. To install by hand, copy `plugin.json`, `backend\`, `.millennium\` and (for in-game toasts) `overlay\` into that folder and restart Steam. Options are in [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md).

## Uninstall

Quit Steam completely, then run this from the repository:

```bash
install.cmd -Uninstall
```

`-Uninstall` removes exactly `millennium\plugins\steam-shortcut-news` — never a game folder. It keeps `%APPDATA%\shcut-news` (the sound library, achievement copies, saved versions and installer backups) and prints where it is; add `-PurgeData` to delete that folder too. `install.cmd -Uninstall -DryRun` prints the plan without changing anything.

The uninstaller does not touch files the overlay installed into a game. Remove those per game from the Shortcut News panel's overlay section, or delete `steam_settings\load_dlls\shortcut_news_overlay.dll` and the `dxgi.dll` proxy from the game root by hand. Achievement stores, saves and `steam_api64.dll` are never touched.

If you no longer have the repository, delete the plugin folder and, if you want, `%APPDATA%\shcut-news` by hand; game folders are still untouched.

## Configure

| Setting | What it does | Default |
|---|---|---|
| Web API key | Authenticates achievement requests. **Save and test** checks it against your library. Stored unencrypted in the client's local storage and sent only to `api.steampowered.com`. | empty |
| Language | Language for news, achievement text and store search. | client language, else English |
| Automatic matching | Resolve a shortcut name to an AppID without asking. | on |
| Hidden achievements | Show achievements Steam hides behind a spoiler. | off |
| Read local emulator stores | Read progress from GSE, Goldberg, RUNE, CODEX and OnlineFix. Read-only. | on |
| Achievement toasts | Show a client toast when a watched store earns something while the shortcut page is open. | on |
| Sound in the Steam window | Play the notification sound with that toast, and in the overlay. The settings list every `.wav` in `%APPDATA%\shcut-news\sounds`; the plugin ships a few presets, and a file you drop in appears in the list. One choice applies to every game. | on |
| Overlay in every game | Install or remove the in-game overlay for every shortcut at once, with a progress line and a summary. Removing keeps the downloaded achievement icons, so a reinstall does not download them again. | — |
| Clear cache | Drop the backend HTTP cache and the resolver's in-memory caches. | — |
| Reset emulator fixes / game matches / settings | Forget the per-game decisions, the stored AppID mappings or every setting. | — |

Per-game overrides live on the full page: any shortcut can be pointed at a Steam AppID by hand, with a warning when the AppID is a DLC or a non-game app.

After a plugin update the overlay DLL in each game folder is stale. Settings → **Overlay in every game** refreshes them in one go: **Remove from every game** deletes the overlay DLL, `overlay.json` and a `dxgi.dll` the plugin placed, but keeps `icons\` and `icons.json`; **Install in every game** then copies the current DLL back and reuses those icons. Shortcuts without a matched Steam AppID are skipped and counted in the summary.

The **Updates** tab shows the SteamDB build feed for the matched Steam game (build number and date) and falls back to Steam's own news feed, saying which source it used, when SteamDB refuses or is offline. **Your version** can be typed by hand — a label like `1.2.3` — and saving it also records the latest build, so a newer build adds a dot to the tab and raises one notification. Shortcuts without a Steam match keep the manual label only.

The API key is kept in the Steam client's local storage — the same place steam-easygrid keeps its SteamGridDB key — and is only ever sent to `api.steampowered.com` through the plugin's own Lua backend, which keeps it out of logs and stores only a non-reversible fingerprint in cache keys.

The plugin keeps its own data in `%APPDATA%\shcut-news`: the sound library and the active choice, a registry of installed games, and per-game copies of achievement progress and the saved version. Settings → **Plugin data** shows the folder, the size and every game, and can clear the copies. Removing the overlay from a game never deletes them, and the panel falls back to the copy (marked "plugin copy") when the emulator store is empty; **Restore to Goldberg** writes it back.

The sound library is a plain folder: `%APPDATA%\shcut-news\sounds`. The plugin seeds it with a few presets on first run; drop any `.wav` you like in there, press **Refresh list** and pick it. The overlay and the Steam-window toast read the same file, so one choice covers every game — nothing is copied into a game folder.

## Limits

<details>
<summary>What does not work, and what the plugin will not touch</summary>

- Achievements need the Web API key for Steam data. Without it the panel can still list the emulator's own `steam_settings\achievements.json`; Steam progress additionally needs the game in the Steam library, local emulator progress does not.
- The emulator's own `steam_settings\achievements.json` supplies the list, not progress: the "List only" badge stays until a store proves progress. Its icon hashes are shown from the Steam CDN, so offline the art stays gray. A Unity repack keeps that folder under `<Game>_Data\Plugins\x86_64`, and the plugin reads it there.
- A RUNE/CODEX build whose `achievements.ini` declares `Count=0` found no achievement list and will never record one; the panel says so and suggests another crack (Goldberg/GSE) or [SteamAutoCrack](https://github.com/SteamAutoCracks/Steam-auto-crack). The plugin only opens that page; it never downloads or runs the tool.
- The in-game toast title comes from the emulator's `steam_settings\achievements.json` (the plugin points the overlay at it with `schemaPath`, including the Unity `_Data\Plugins\x86_64` folder); when that file is missing, the panel's `icons.json` supplies the name. The plugin seeds `icons.json` at install and fills `load_dlls\icons\` from the Steam page (the images are already in its cache); the overlay retries missing icons once a minute. The notification sound plays once — the Steam-window toast skips it while the overlay is installed.
- Local emulator progress only exists when the copy actually uses an emulator. Retail, GOG and Epic builds of the same game do not write those files.
- The shortcut's AppID has to match the store copy the emulator wrote for; the plugin does not guess from file names.
- Automatic matching treats a lone `X`, `V` or `I` as part of the title, not as a sequel number: "Mega Man X" will not auto-match "Mega Man 10".
- The plugin never writes into Steam's database and never ships or replaces `steam_api64.dll` or an emulator's own DLLs. Files it can create, each after an explicit confirmation, are `steam_settings\achievements.json`, a missing `steam_settings\steam_appid.txt` (only while that schema is created, never overwriting one), the overlay files under `steam_settings\load_dlls`, and — only for emulators without `load_dlls` — a `dxgi.dll` proxy next to the game exe. For GSE it also edits `steam_settings\configs.overlay.ini` to disable GSE's own overlay; if that edit cannot be written the install fails.
- The `dxgi.dll` proxy is 64-bit only, never overwrites a foreign `dxgi.dll` (ReShade and similar) and keeps forwarding every system dxgi export. It is why RUNE, CODEX and the regular Goldberg build can load the overlay at all.
- The in-game renderer draws D3D11 and D3D12. Vulkan titles keep the Steam-client toast; the implicit layer is planned for 0.10.0.
- The notification sound must be a `.wav` (the overlay plays it through WinMM); any length works, but a huge file is read on every toast. The plugin does not scale the volume: the toast is either on or off.
- The Updates tab uses SteamDB's public patch-notes RSS, a third-party service. It only reads that feed — never the site — and falls back to Steam's news when the feed refuses. Build numbers are SteamDB's, not a publisher version string.
- The per-game files in `%APPDATA%\shcut-news` are a backup and a display source, never the file the emulator reads. If the game folder is deleted, the copy survives; if the emulator store is deleted, the panel shows the copy until you restore it. Icons and `overlay.json` are deliberately **not** mirrored — they live only in the game folder and the panel re-syncs the art from Steam.
- A D3D12 title is hooked through the same `Present` detour: the overlay learns the game's own direct command queue and submits one small command list before the flip. It never creates a second render device and never blocks the present thread.
- HDR and 10-bit swap chains are drawn in the game's format, but the toast bitmap is plain BGRA, so on such a chain the card may look slightly different from the D3D11 path.
- A post without a picture in its body is shown as a text card; the plugin does not repeat the game's header art for every row. There is no store-media strip and no Community Hub scraping. If Steam changes the app-page layout, the news block falls back to a floating card in the corner.
- The home-page shelf and the unread marker are client-local: the shelf needs Steam's home layout to expose a scrolling column and hides instead of guessing when that changes, and the marker is not synced between machines.
- Live unlock toasts need the shortcut page to be open and the local emulator file to change. Steam progress is never polled in real time.
</details>

## Development

```bash
pnpm install
pnpm test          # frontend core under Node 24+
pnpm test:lua      # Lua backend: syntax, whitelist and emulator parsers
pnpm run typecheck
pnpm run build
```

No Steam client is needed for the tests. The overlay builds with `cargo build --workspace --manifest-path overlay/Cargo.toml --release` on Windows. See [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md).

## Documentation

- [Architecture](docs/ARCHITECTURE.md): modules, data flow, caches, Steam hooks, storage.
- [Development](docs/DEVELOPMENT.md): toolchain, tests, local install, emulator layout, overlay internals.
- [Roadmap](docs/ROADMAP.md): what changed in each release and why.
- [Release notes](docs/releases/): what changed in each release, what does not work and how to remove it.

## License

MIT, see [LICENSE](LICENSE).
