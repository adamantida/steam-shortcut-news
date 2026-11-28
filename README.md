# Shortcut News

A [Millennium](https://github.com/SteamClientHomebrew/Millennium) plugin for the Steam desktop client. It gives non-Steam shortcuts the part of a game page they normally lack: news, update announcements and achievements.

A shortcut added through "Add a Non-Steam Game" gets a tile and an empty dashed box where Steam would show news. The plugin looks the game up on Steam and fills that box.

## Features

- **News** on the game page of a shortcut, with thumbnails, dates and sources, placed where a real game shows its feed.
- **Updates** tab that keeps only announcements, patch notes and changelogs.
- **Achievements**: progress bar, unlock state, worldwide rarity and hidden entries, in a compact strip on the page and in full on the plugin page.
- **Name matching**: manual AppID first, then an exact match among owned games, then the Steam store search with scoring. A wrong guess can be corrected per game.

## Good to know

News are public. Any game that exists on Steam has them, and a registered Steam account is enough. The game does not have to be owned or even in the library.

Ownership only matters for achievements. Steam stores your unlocks only for games in your library, so owned games show your progress and everything else shows the achievement list with its worldwide rarity.

## Requirements

- Windows
- Millennium 3.x
- Steam desktop client
- A free Steam Web API key for achievements, from https://steamcommunity.com/dev/apikey

## Install

```
git clone https://github.com/adamantida/steam-shortcut-news
cd steam-shortcut-news
install.cmd
```

The installer runs `pnpm install`, `pnpm run build`, copies the plugin into `millennium/plugins/steam-shortcut-news` and asks for a Steam restart. Manual steps and options are in [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md).

## Configuration

The settings live in the plugin panel: Web API key, language, automatic matching, hidden achievements, cache reset and per game AppID overrides.

## Limitations

- Achievements need the Web API key, and personal progress needs the game in the Steam library.
- The plugin reads achievements from Steam only. Local emulator stores are on the [roadmap](docs/ROADMAP.md), not implemented.
- Store screenshots and trailers are not shown yet.
- If Steam changes the app page layout, the block falls back to a floating card.

## Documentation

- [Architecture](docs/ARCHITECTURE.md): modules, data flow, where the plugin hooks into Steam.
- [Development](docs/DEVELOPMENT.md): toolchain, build, install, debugging.
- [Roadmap](docs/ROADMAP.md): what is done and what is planned.

## License

MIT, see [LICENSE](LICENSE).
