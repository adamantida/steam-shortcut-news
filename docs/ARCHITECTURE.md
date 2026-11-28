# Architecture

The plugin has two halves. Millennium loads the Lua backend into its own Lua VM and the compiled bundle into the Steam UI, which is a CEF browser. Everything that touches the network or the filesystem happens in Lua, everything that draws happens in TypeScript.

```
Steam UI (CEF)
  index.tsx
    ├── route /shortcut-news ──────► components/page.tsx      full page, tabs
    ├── placement watcher ─────────► components/app-card.tsx  block on the game page
    └── plugin panel ──────────────► components/settings.tsx  key, language, overrides
                                            │
                    MILLENNIUM_API.callable │ IPC
                                            ▼
Lua backend (millennium.luavm64.exe)
  main.lua    api_get, get_context, cache_clear, log_frontend
  steam.lua   endpoint whitelist, TTL cache, http.get
                                            │
                                        HTTPS
                                            ▼
                    api.steampowered.com, store.steampowered.com
```

## Frontend modules

| Path | Responsibility |
|---|---|
| `frontend/index.tsx` | Plugin entry: registers the route and the panel, hooks window creation, keeps the news block in place. No rendering logic. |
| `frontend/components/page.tsx` | The full page: shortcut list, selection, news and achievements tabs. |
| `frontend/components/app-card.tsx` | The block that sits on the game page, inline or floating. Owns the fetch cycle for the selected game. |
| `frontend/components/news-row.tsx` | One news entry with a thumbnail, date and source. |
| `frontend/components/news-list.tsx` | News list and the updates filter. |
| `frontend/components/achievements-strip.tsx` | Compact achievements panel used inside the game page block. |
| `frontend/components/achievements-view.tsx` | Full achievements tab with empty, loading and error states. |
| `frontend/components/settings.tsx` | Settings panel. |
| `frontend/core/api.ts` | Steam endpoints and their payload types. Nothing else touches URLs. |
| `frontend/core/backend.ts` | `callable` wrappers around the Lua methods. |
| `frontend/core/resolve.ts` | Shortcut to AppID matching, owned games cache, achievements loader. |
| `frontend/core/steam.ts` | Types and pure helpers: name normalisation, scoring, text cleanup, first image. |
| `frontend/core/store.ts` | localStorage: config, mappings. |
| `frontend/core/library.ts` | Thin wrappers over `appStore` and `collectionStore`. |
| `frontend/core/router.ts` | Current AppID and route subscriptions. |
| `frontend/core/dom.ts` | Finding and preparing the placeholder box. |
| `frontend/core/theme.ts` | Colours and shared styles. |
| `frontend/core/debug.ts` | Debug switch and prefixed logging. |

## Backend modules

| Path | Responsibility |
|---|---|
| `backend/main.lua` | Plugin lifecycle, the methods the frontend calls, SteamID lookup through `loginusers.vdf`. |
| `backend/steam.lua` | Whitelist, cache, HTTP. The only place that builds requests. |

Allowed endpoints, everything else is refused before a request is made:

- `api.steampowered.com/ISteamNews/`
- `api.steampowered.com/ISteamUserStats/`
- `api.steampowered.com/IPlayerService/`
- `store.steampowered.com/api/storesearch/`

Cache lifetimes: news 10 minutes, achievement schema and rarity 24 hours, player progress 5 minutes, owned games 1 hour, store search 24 hours. The cache key is the URL with the API key stripped, so the secret never ends up in a log line.

## Data flow

1. The router reports a page change, `core/router.ts` turns the path into an AppID.
2. `resolve.ts` maps the shortcut to a Steam AppID: manual override, exact name among owned games, then store search with scoring. Results are stored per shortcut.
3. `api.ts` asks the backend for `GetNewsForApp`, achievement schema, player progress and rarity in parallel.
4. The backend serves from cache or fetches, and returns raw JSON.
5. Components render. The page and the game page block share the same leaves, so they always look the same.

## Where the plugin hooks into Steam

| Hook | Purpose | Fallback |
|---|---|---|
| `MainWindowBrowserManager.m_lastLocation` plus `finished-request` | Know which game page is open | None, the card stays hidden |
| `Millennium.AddWindowCreateHook` | Reach the library document, `SP Desktop*` | Main document after 5 seconds |
| `routerHook.addRoute` | The `/shortcut-news` page | Nothing, the panel still opens |
| `definePlugin` | The plugin panel in Millennium | None |
| `SP_REACTDOM.createRoot` | Mount the block into the library document | Floating card if the placeholder is missing |

Millennium's global components did not render inside the library window on the tested client, which is why the block is mounted by hand the same way steam-easygrid mounts its buttons.

## Placement strategy

Steam's class names are hashes and change between releases, so the block is not attached to a class. It looks for the dashed "some information is missing" box that Steam draws on a shortcut page, which is a layout property rather than a name. When found, the box is reused as the container: its border and padding are cleared and its children are hidden, not removed, so Steam's React tree stays intact. A watcher re-checks every two seconds and re-inserts the block if Steam re-rendered the page.

When no dashed box exists, the plugin falls back to a floating card in the corner.

## Storage

localStorage keys:

| Key | Contents |
|---|---|
| `steam-shortcut-news.config` | API key, language, matching toggle, hidden achievements |
| `steam-shortcut-news.mapping` | Shortcut AppID to Steam AppID, with source and confirmation |
| `steam-shortcut-news.card-collapsed` | Floating card state |
| `steam-shortcut-news.debug` | `1` turns on debug logging |

The API key lives in the Steam client's localStorage, the same place steam-easygrid keeps its SteamGridDB key, and is only sent to `api.steampowered.com` through the plugin's own backend.
