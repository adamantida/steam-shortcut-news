# Contracts: 0.2.0 / 0.3.0 (historical)

> Historical design contract for the 0.2.0/0.3.0 waves, kept for reference. The
> code is the current source of truth; the two facts below were corrected after
> the fact and the ownership rules are no longer in use.

Frozen interfaces for the implementation wave. Change them only through the lead; every agent codes against this file and checks call sites with CodeGraph before editing shared symbols.

## Ownership

| Agent | Files |
|---|---|
| lead | `frontend/core/steam.ts`, `frontend/core/errors.ts`, `docs/CONTRACTS.md`, `.gitignore`, `package.json`, `plugin.json` |
| backend-lua | `backend/**` |
| frontend-core | `frontend/core/api.ts`, `context.ts`, `resolve.ts`, `achievements-model.ts`, `store.ts`, `use-store.ts`, `backend.ts` |
| frontend-ui | `frontend/index.tsx`, `frontend/components/**`, `frontend/core/dom.ts`, `router.ts`, `theme.ts`, `format.ts`, `navigation.ts`, `strings.ts`, `selection.ts` |
| qa-docs | `tests/**`, `.github/**`, `README.md`, `docs/**` except this file |

## Shared types (already in `frontend/core/steam.ts`)

- `NewsItem`, `Achievement`, `ProgressSource`, `Mapping`, `Context`, `StoreSearchItem`, `AppDetails`, `EmulatorProgress`.
- `Mapping.verified?: boolean` — store guess checked against appdetails. Old mappings without it are unverified.
- `SHORTCUT_APP_TYPE = 1073741824`, `SHORTCUT_APPID_FLOOR = 2147483648`.
- Pure helpers: `normalizeName`, `isLikelyNoise`, `scoreName`, `pickBestMatch`, `mergeStoreResults`, `stripHtml`, `firstImage`, `isUpdatePost`, `parseAppIdInput`, `isShortcutAppId`.

## Errors (already in `frontend/core/errors.ts`)

```ts
type ApiFailureKind = "auth" | "privacy" | "rate" | "server" | "network" | "http" | "parse" | "no-context";
type ApiFailure = { kind: ApiFailureKind; status: number; message: string };
type ApiResult<T> = { data: T; error: null } | { data: null; error: ApiFailure };
```

`classifyFailure(status, body)`, `classifyPlayerPayload(error)`, `parseFailure(message)`, `noContextFailure()`, `ok(data)`, `fail(error)`, `redactSecrets(value)`.

## Config (`frontend/core/store.ts`)

```ts
type Config = {
    apiKey: string;
    language: string;
    autoResolve: boolean;
    showHiddenAchievements: boolean;
    readEmulatorStores: boolean; // new, default true
    showUnlockToasts: boolean;   // added in 0.4.0, default true
};
```

Storage keys stay `steam-shortcut-news.config` and `steam-shortcut-news.mapping`. Add `steam-shortcut-news.open-appid` for card → page selection only.

## Context (`frontend/core/context.ts`)

```ts
async function getContext(): Promise<Context | null>;
```

Cached promise, retry after failure, maps backend `steamid64/steam_path/userdata_path`.

## API (`frontend/core/api.ts`)

```ts
async function fetchNews(appid: number, language: string, count?: number): Promise<ApiResult<NewsItem[]>>;
async function searchStore(term: string, language: string): Promise<ApiResult<StoreSearchItem[]>>;
async function fetchOwnedGames(apiKey: string, steamid64: string): Promise<ApiResult<{ games: OwnedGame[]; visible: boolean }>>;
async function fetchSchema(apiKey: string, appid: number, language: string): Promise<ApiResult<SchemaPayload>>;
async function fetchPlayerStats(apiKey: string, appid: number, steamid64: string, language: string): Promise<ApiResult<PlayerPayload>>;
async function fetchGlobalPercentages(appid: number): Promise<ApiResult<GlobalPayload>>;
async function fetchAppDetails(appid: number, language: string): Promise<ApiResult<AppDetails | null>>;
async function fetchEmulatorAchievements(appid: number): Promise<ApiResult<EmulatorProgress | null>>;
function clearApiCaches(): Promise<void>;
```

Rules: in-flight dedupe by URL, 20 s timeout, accept the legacy backend format (raw Steam JSON) while the new envelope is rolling out, never log a key.

## Resolver (`frontend/core/resolve.ts`)

```ts
type OwnedGamesResult = { games: OwnedGame[] | null; visible: boolean; error: ApiFailure | null };
async function getOwnedGames(config: Config, options?: { force?: boolean }): Promise<OwnedGamesResult>;
async function resolveShortcut(shortcut: { appid: number; name: string }, config: Config): Promise<Mapping | null>;
type AchievementView = {
    achievements: Achievement[];
    owned: boolean | null;
    hasApiKey: boolean;
    progressSource: ProgressSource | null;
    progressError: ApiFailure | null;
    listError: ApiFailure | null;
    localStore: EmulatorProgress | null;
};
async function loadAchievementsFor(steamAppId: number, config: Config): Promise<AchievementView>;
function invalidateOwnedGames(): void;
```

`owned === null` means unknown; never collapse it to `false`. Owned cache TTL 1 hour, keyed by `apiKey + steamid64`. If `owned === false`, do not call GetPlayerAchievements.

## Achievements model

```ts
function buildAchievements(
    schema: SchemaPayload | null,
    player: PlayerPayload | null,
    global: GlobalPayload | null,
    emulator?: EmulatorProgress | null,
): { achievements: Achievement[]; progressSource: ProgressSource | null };
```

Progress matrix:

| Steam player | owned | emulator | Result |
|---|---|---|---|
| success=true | any | any | source=steam; X/N is real, 0 is allowed |
| unavailable | false | entries>0 | source=emulator; badge "local, not Steam" |
| unavailable | false | none | no bar; list + worldwide rarity; "not in library" |
| unavailable | true | entries>0 | source=emulator; Steam progress unavailable |
| unavailable | true/null | none | no bar; explain auth/privacy/unknown |
| no key | any | any | key prompt; no list |

## Backend IPC

New `api_get` envelope:

```json
{"ok":true,"status":200,"body":"...","cached":false}
{"ok":false,"status":403,"error":"forbidden","body":"...","cached":false}
```

Negative cache: 401/403 60 s, 429 60 s, 5xx/network 30 s. HTTP timeout 15 s, cache max 256 entries, redact `key=`/`access_token=`/`token=`. `cache_clear` clears HTTP + emulator caches. Whitelist adds `store.steampowered.com/api/appdetails` (TTL 24 h, `filters=basic`).

New method (0.3.0):

```ts
read_emulator_achievements({ appid: number }): string // JSON EmulatorProgress or {"source":"","entries":0,"earned":{},"sources":{}}
```

## CodeGraph workflow

1. `codegraph_explore` before locating/understanding code; pass the worktree path when the default resolves to the main checkout.
2. Before editing shared symbols, inspect blast radius (`AchievementView`, `buildAchievements`, `getOwnedGames`, `api_get`, `createRoot`) and update all callers.
3. `codegraph_sync` after each edit batch; `codegraph_status` must show `pendingChanges = 0` before task completion.
4. Reviewers verify call paths with CodeGraph, not only by reading the diff.

## Additional pure signatures (tests depend on these)

```ts
// frontend/core/store.ts (frontend-core)
function sanitizeConfig(raw: unknown): Config;
function sanitizeMapping(raw: unknown): Record<string, Mapping>;

// frontend/core/achievements-model.ts (frontend-core)
function buildAchievements(
    schema: SchemaPayload | null,
    player: PlayerPayload | null,
    global: GlobalPayload | null,
    emulator?: EmulatorProgress | null,
): { achievements: Achievement[]; progressSource: ProgressSource | null };

// frontend/core/dom.ts (frontend-ui)
type PlaceholderMetrics = {
    width: number;
    height: number;
    borderStyle: string;
    display: string;
    visibility: string;
    textLength: number;
    fixed: boolean;
};
function isPlaceholderCandidate(metrics: PlaceholderMetrics): boolean;
```

## Acceptance checklist

- No fake "0 of N" when progress is unavailable.
- No blank placeholder; Steam's box restored on dismount.
- One watcher, no duplicate in-flight requests, negative cache bounded.
- `pnpm test`, Lua tests, `pnpm typecheck`, `pnpm build` pass.
- AppID 10, store link and DLC warning work.
- Updates tab uses patch/update tags/title, not any announcement.
