# Development

## Toolchain

- Node.js 22 or newer
- pnpm
- The plugin is bundled by `@steambrew/ttc`, the same tool Millennium plugins use

`package.json` pins `typescript` to 5.9.3 through a pnpm override. TypeScript 7, which the ttc dependency would otherwise install, is not compatible with the Rollup TypeScript plugin that ttc uses, and the build fails with `Cannot read properties of undefined (reading 'ES2015')`. Do not remove the override without testing the build.

## Commands

```
pnpm install            # dependencies
pnpm run dev            # development bundle into .millennium/Dist/index.js
pnpm run build          # production bundle
pnpm run typecheck      # tsc -p frontend --noEmit
```

`pnpm run dev` and `pnpm run build` do not type check, ttc only bundles. Run `pnpm run typecheck` before committing.

## Install into Steam

```
install.cmd                    # or: pnpm install && pnpm run build, then install.cmd
install.cmd -SteamPath "D:\Steam"
install.cmd -Force             # copy while Steam is running
```

The script refuses to run while `steam.exe` is open unless `-Force` is passed, builds the plugin, replaces `<Steam>\millennium\plugins\steam-shortcut-news` and reminds you to restart Steam. Restarting is required: Millennium reads plugin bundles at client start, and the reload button in this Millennium build fails with `Function not found: Core_ReloadPlugin`.

## Debugging

Plugin output goes to the Steam console, which is written to `<Steam>\logs\webhelper_js.txt`:

```
grep "shortcut-news" "<Steam>/logs/webhelper_js.txt"
```

Only warnings and errors are logged by default. For the full trace, set the flag in the Steam console and restart the client:

```js
localStorage.setItem("steam-shortcut-news.debug", "1")
```

Lua output is separate. It goes to Millennium's plugin backend log, visible in its settings, not to the text logs.

## Testing without Steam

`frontend/core/` is free of Steam globals, so the pure parts run under Node 26 directly, which strips types:

```
node --input-type=module -e "import('./frontend/core/steam.ts').then(m => console.log(m.normalizeName('Kingdom Come: Deliverance II')))"
```

The matching rules are the part worth testing this way: name normalisation, roman numerals, scoring, and the achievements merge in `core/achievements-model.ts`.

## Release

Pushing a tag `v*` runs `.github/workflows/build.yml`, which type checks, builds, packs `plugin.json`, `backend/` and `.millennium/Dist/`, and attaches the zip to a GitHub release.

## Layout

```
plugin.json              Millennium manifest, the name must match the folder
package.json             scripts and dependencies
backend/                 Lua backend, loaded by Millennium
frontend/core/           logic with no Steam globals where possible
frontend/components/     UI
frontend/index.tsx       plugin entry point
docs/                    architecture, development, roadmap
install.ps1, install.cmd installer
```
