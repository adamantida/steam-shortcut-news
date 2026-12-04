import {
    overlay_icons,
    overlay_install,
    overlay_migrate_achievements,
    overlay_migrate_saves,
    overlay_refresh,
    overlay_remove,
    overlay_status,
    overlay_store_icons,
    overlay_test,
} from "./backend";
import { parseObject } from "./json";

/** One emulator save root: the `remote` folder below its store. */
export type OverlaySaveStore = {
    key: string;
    path: string;
    exists: boolean;
    files: number;
    bytes: number;
};

export type OverlaySaves = {
    /** Emulator kind that owns the save the game currently writes. */
    active: string;
    target: OverlaySaveStore | null;
    sources: OverlaySaveStore[];
};

/** Which emulator store currently owns the achievement progress. */
export type OverlayAchievements = {
    source: string;
    entries: number;
    sources: string[];
};

export type OverlayLoader = "load_dlls" | "dxgi" | "blocked";

/** Achievement art the overlay has cached for its toasts. */
export type OverlayIcons = {
    manifest: boolean;
    /** How many icons the manifest promises. */
    expected?: number;
    /** Unix seconds of the manifest write, when the backend knows it. */
    updated?: number;
    /** Achievement names the manifest lists but the cache does not have yet. */
    missing?: string[];
    count: number;
    dir: string;
};

export type OverlayStatus = {
    ok: boolean;
    installed: boolean;
    dllPresent: boolean;
    configPresent: boolean;
    gseExperimental: boolean;
    loadDir: string;
    renderer?: "dx12" | "unknown";
    /** Which emulator owns the game folder: rune, gse, goldberg, codex or none. */
    emulator: string;
    emulatorAppId: string;
    emulatorUser: string;
    exe64: boolean;
    /** load_dlls when the emulator can load DLLs, dxgi when the plugin proxy is used. */
    loader: OverlayLoader;
    loaderReason: string;
    loaderPath: string;
    loaderInstalled: boolean;
    loaderConflict: boolean;
    icons?: OverlayIcons;
    saves?: OverlaySaves;
    achievements?: OverlayAchievements;
    reason?: string;
};

/** True when the backend found strong D3D12 markers in the game folder. */
export function overlayIsDx12(status: OverlayStatus | null): boolean {
    return status !== null && status.renderer === "dx12";
}

/** Which loader the panel should offer; older backends only report gseExperimental. */
export function overlayLoaderKind(status: OverlayStatus | null): OverlayLoader {
    if (status === null || status.ok !== true) {
        return "blocked";
    }
    if (status.loader === "load_dlls" || status.loader === "dxgi" || status.loader === "blocked") {
        return status.loader;
    }
    return status.gseExperimental === true ? "load_dlls" : "blocked";
}

/** Why the loader is blocked: dxgi-conflict, not-64-bit, plugin-loader-missing or "". */
export function overlayLoaderBlockedReason(status: OverlayStatus | null): string {
    if (status === null || status.ok !== true) {
        return "";
    }
    return typeof status.loaderReason === "string" ? status.loaderReason : "";
}

/** Copying saves into the Goldberg store only helps when Goldberg runs the game. */
export function overlayCanMigrate(status: OverlayStatus | null): boolean {
    if (status === null || status.ok !== true) {
        return false;
    }
    const active = status.emulator || status.saves?.active || "";
    return active === "gse" || active === "goldberg";
}

export type OverlayInstallRequest = {
    exePath: string;
    appid: number;
    steamAppId: number;
    appids?: string[];
    gameName: string;
    language: string;
    sound?: boolean;
    position?: "bottom-right" | "bottom-left" | "top-right" | "top-left";
};

export type OverlayRefreshResult = {
    ok: boolean;
    /** Game folders whose overlay files (and sound) were rewritten. */
    updated: number;
};

export type OverlayInstallResult = {
    ok: boolean;
    loader?: OverlayLoader;
    loaderPath?: string;
    gseExperimental: boolean;
    renderer?: "dx12" | "unknown";
    dll?: string;
    config?: string;
    reason?: string;
};

export type OverlayMigrationResult = {
    ok: boolean;
    reason?: string;
    from?: string;
    target?: string;
    copied?: number;
    backups?: number;
    targetPath?: string;
};

export type OverlayAchievementMigrationResult = {
    ok: boolean;
    reason?: string;
    from?: string;
    target?: string;
    migrated?: number;
    targetPath?: string;
    backup?: string;
};

function asStore(value: unknown): OverlaySaveStore | null {
    if (!value || typeof value !== "object") {
        return null;
    }
    const raw = value as Record<string, unknown>;
    const key = typeof raw.key === "string" ? raw.key : "";
    const path = typeof raw.path === "string" ? raw.path : "";
    if (!key || !path) {
        return null;
    }
    return {
        key,
        path,
        exists: raw.exists === true,
        files: typeof raw.files === "number" && Number.isFinite(raw.files) ? raw.files : 0,
        bytes: typeof raw.bytes === "number" && Number.isFinite(raw.bytes) ? raw.bytes : 0,
    };
}

function normalizeSaves(value: unknown): OverlaySaves | undefined {
    if (!value || typeof value !== "object") {
        return undefined;
    }
    const raw = value as Record<string, unknown>;
    const target = asStore(raw.target);
    const sources = Array.isArray(raw.sources)
        ? raw.sources.map(asStore).filter((store): store is OverlaySaveStore => store !== null)
        : [];
    return { active: typeof raw.active === "string" ? raw.active : "", target, sources };
}

function normalizeIcons(value: unknown): OverlayIcons | undefined {
    if (!value || typeof value !== "object") {
        return undefined;
    }
    const raw = value as Record<string, unknown>;
    return {
        manifest: raw.manifest === true,
        expected: typeof raw.expected === "number" && Number.isFinite(raw.expected) ? raw.expected : undefined,
        updated: typeof raw.updated === "number" && Number.isFinite(raw.updated) ? raw.updated : undefined,
        missing: Array.isArray(raw.missing)
            ? raw.missing.filter((name): name is string => typeof name === "string")
            : undefined,
        count: typeof raw.count === "number" && Number.isFinite(raw.count) ? raw.count : 0,
        dir: typeof raw.dir === "string" ? raw.dir : "",
    };
}

function normalizeAchievements(value: unknown): OverlayAchievements | undefined {
    if (!value || typeof value !== "object") {
        return undefined;
    }
    const raw = value as Record<string, unknown>;
    return {
        source: typeof raw.source === "string" ? raw.source : "",
        entries: typeof raw.entries === "number" && Number.isFinite(raw.entries) ? raw.entries : 0,
        sources: Array.isArray(raw.sources) ? raw.sources.filter((item): item is string => typeof item === "string") : [],
    };
}

function asRenderer(value: unknown): "dx12" | "unknown" {
    return value === "dx12" ? "dx12" : "unknown";
}

/** Older backends only know gseExperimental; the panel still gets a loader kind. */
function asLoader(value: unknown, gseExperimental: boolean): OverlayLoader {
    if (value === "load_dlls" || value === "dxgi" || value === "blocked") {
        return value;
    }
    return gseExperimental ? "load_dlls" : "blocked";
}

export async function overlayStatus(exePath: string, steamAppId?: number | null): Promise<OverlayStatus | null> {
    if (!exePath) {
        return null;
    }
    try {
        const payload: Record<string, unknown> = { exePath };
        if (steamAppId !== undefined && steamAppId !== null) {
            payload.steamAppId = steamAppId;
        }
        const answer = parseObject(await Promise.resolve(overlay_status({ payload: JSON.stringify(payload) })));
        if (!answer) {
            return null;
        }
        return {
            ok: answer.ok === true,
            installed: answer.installed === true,
            dllPresent: answer.dllPresent === true,
            configPresent: answer.configPresent === true,
            gseExperimental: answer.gseExperimental === true,
            loadDir: typeof answer.loadDir === "string" ? answer.loadDir : "",
            renderer: asRenderer(answer.renderer),
            emulator: typeof answer.emulator === "string" ? answer.emulator : "",
            emulatorAppId: typeof answer.emulatorAppId === "string" ? answer.emulatorAppId : "",
            emulatorUser: typeof answer.emulatorUser === "string" ? answer.emulatorUser : "",
            exe64: answer.exe64 === true,
            loader: asLoader(answer.loader, answer.gseExperimental === true),
            loaderReason: typeof answer.loaderReason === "string" ? answer.loaderReason : "",
            loaderPath: typeof answer.loaderPath === "string" ? answer.loaderPath : "",
            loaderInstalled: answer.loaderInstalled === true,
            loaderConflict: answer.loaderConflict === true,
            icons: normalizeIcons(answer.icons),
            saves: normalizeSaves(answer.saves),
            achievements: normalizeAchievements(answer.achievements),
            reason: typeof answer.reason === "string" ? answer.reason : undefined,
        };
    } catch {
        return null;
    }
}

export async function installOverlay(request: OverlayInstallRequest): Promise<OverlayInstallResult> {
    try {
        const answer = parseObject(await Promise.resolve(overlay_install({ payload: JSON.stringify(request) })));
        return {
            ok: answer?.ok === true,
            loader: asLoader(answer?.loader, answer?.gseExperimental === true),
            loaderPath: typeof answer?.loaderPath === "string" ? answer.loaderPath : undefined,
            gseExperimental: answer?.gseExperimental === true,
            renderer: asRenderer(answer?.renderer),
            dll: typeof answer?.dll === "string" ? answer.dll : undefined,
            config: typeof answer?.config === "string" ? answer.config : undefined,
            reason: typeof answer?.reason === "string" ? answer.reason : undefined,
        };
    } catch {
        return { ok: false, gseExperimental: false, reason: "call-failed" };
    }
}

/**
 * Re-copy the installed overlay files into the game folders. The custom
 * notification sound is one of them, so this runs after the sound changes.
 */
export async function overlayRefresh(sound: boolean): Promise<OverlayRefreshResult> {
    try {
        const answer = parseObject(await Promise.resolve(overlay_refresh({ payload: JSON.stringify({ sound }) })));
        if (!answer) {
            return { ok: false, updated: 0 };
        }
        return {
            ok: answer.ok === true,
            updated: typeof answer.updated === "number" && Number.isFinite(answer.updated) ? answer.updated : 0,
        };
    } catch {
        return { ok: false, updated: 0 };
    }
}

/** Copy the old RUNE/CODEX/GSE saves into the Goldberg store before the game runs. */
export async function migrateOverlaySaves(
    exePath: string,
    steamAppId: number,
    from: string,
): Promise<OverlayMigrationResult> {
    try {
        const answer = parseObject(
            await Promise.resolve(overlay_migrate_saves({ payload: JSON.stringify({ exePath, steamAppId, from }) })),
        );
        if (!answer) {
            return { ok: false, reason: "invalid-answer" };
        }
        return {
            ok: answer.ok === true,
            reason: typeof answer.reason === "string" ? answer.reason : undefined,
            from: typeof answer.from === "string" ? answer.from : undefined,
            target: typeof answer.target === "string" ? answer.target : undefined,
            copied: typeof answer.copied === "number" ? answer.copied : 0,
            backups: typeof answer.backups === "number" ? answer.backups : 0,
            targetPath: typeof answer.targetPath === "string" ? answer.targetPath : undefined,
        };
    } catch {
        return { ok: false, reason: "call-failed" };
    }
}

/** Merge the old RUNE/CODEX/GSE unlocks into the Goldberg achievements file. */
export async function migrateOverlayAchievements(
    exePath: string,
    steamAppId: number,
    from: string,
): Promise<OverlayAchievementMigrationResult> {
    try {
        const answer = parseObject(
            await Promise.resolve(
                overlay_migrate_achievements({ payload: JSON.stringify({ exePath, steamAppId, from }) }),
            ),
        );
        if (!answer) {
            return { ok: false, reason: "invalid-answer" };
        }
        return {
            ok: answer.ok === true,
            reason: typeof answer.reason === "string" ? answer.reason : undefined,
            from: typeof answer.from === "string" ? answer.from : undefined,
            target: typeof answer.target === "string" ? answer.target : undefined,
            migrated: typeof answer.migrated === "number" ? answer.migrated : 0,
            targetPath: typeof answer.targetPath === "string" ? answer.targetPath : undefined,
            backup: typeof answer.backup === "string" ? answer.backup : undefined,
        };
    } catch {
        return { ok: false, reason: "call-failed" };
    }
}

export type OverlayIconSource = {
    apiname: string;
    icon: string;
    icongray: string;
    /** Global unlock percentage when the client knows it; the toast shows rarity. */
    globalPercent?: number;
    /** Human title and description, so the toast never falls back to the API name. */
    displayName?: string;
    description?: string;
};

export type OverlayIconSyncResult = {
    ok: boolean;
    count: number;
    reason?: string;
};

/** Store the icon URLs the overlay will download and cache for its toasts. */
export async function syncOverlayIcons(
    exePath: string,
    steamAppId: number,
    achievements: OverlayIconSource[],
): Promise<OverlayIconSyncResult> {
    const icons = achievements
        .filter((achievement) => achievement.icon || achievement.icongray || achievement.displayName)
        .map((achievement) => ({
            name: achievement.apiname,
            icon: achievement.icon,
            icongray: achievement.icongray,
            displayName: achievement.displayName,
            description: achievement.description,
            percent: typeof achievement.globalPercent === "number" ? achievement.globalPercent : null,
        }));
    if (!exePath || icons.length === 0) {
        return { ok: true, count: 0 };
    }
    try {
        const answer = parseObject(
            await Promise.resolve(overlay_icons({ payload: JSON.stringify({ exePath, steamAppId, icons }) })),
        );
        if (!answer) {
            return { ok: false, count: 0, reason: "invalid-answer" };
        }
        return {
            ok: answer.ok === true,
            count: typeof answer.count === "number" && Number.isFinite(answer.count) ? answer.count : 0,
            reason: typeof answer.reason === "string" ? answer.reason : undefined,
        };
    } catch {
        return { ok: false, count: 0, reason: "call-failed" };
    }
}

export type OverlayStoreResult = {
    ok: boolean;
    stored: number;
    skipped: number;
    failed: number;
};

/** Send icon bytes the Steam page fetched to the backend cache. */
export async function storeOverlayIcons(
    exePath: string,
    steamAppId: number,
    icons: Array<{ name: string; data: string }>,
): Promise<OverlayStoreResult> {
    if (!exePath || icons.length === 0) {
        return { ok: false, stored: 0, skipped: 0, failed: 0 };
    }
    try {
        const answer = parseObject(
            await Promise.resolve(
                overlay_store_icons({ payload: JSON.stringify({ exePath, steamAppId, icons }) }),
            ),
        );
        if (!answer) {
            return { ok: false, stored: 0, skipped: 0, failed: icons.length };
        }
        return {
            ok: answer.ok === true,
            stored: typeof answer.stored === "number" && Number.isFinite(answer.stored) ? answer.stored : 0,
            skipped: typeof answer.skipped === "number" && Number.isFinite(answer.skipped) ? answer.skipped : 0,
            failed: typeof answer.failed === "number" && Number.isFinite(answer.failed) ? answer.failed : 0,
        };
    } catch {
        return { ok: false, stored: 0, skipped: 0, failed: icons.length };
    }
}

function bytesToBase64(bytes: Uint8Array): string {
    let binary = "";
    const chunk = 0x8000;
    for (let index = 0; index < bytes.length; index += chunk) {
        binary += String.fromCharCode(...bytes.subarray(index, index + chunk));
    }
    return btoa(binary);
}

/** Read one icon through the CEF cache; fall back to a canvas if fetch is blocked. */
async function fetchIconBase64(url: string): Promise<string | null> {
    if (!url) {
        return null;
    }
    try {
        const response = await fetch(url, { mode: "cors", credentials: "omit", cache: "force-cache" });
        if (response.ok) {
            const buffer = await response.arrayBuffer();
            if (buffer.byteLength > 0 && buffer.byteLength <= 1024 * 1024) {
                return bytesToBase64(new Uint8Array(buffer));
            }
        }
    } catch {
        // CSP/CORS can refuse fetch; the canvas path below uses the same cache.
    }
    if (typeof document === "undefined" || typeof Image === "undefined") {
        return null;
    }
    return new Promise((resolve) => {
        try {
            const image = new Image();
            image.crossOrigin = "anonymous";
            image.onload = () => {
                try {
                    const canvas = document.createElement("canvas");
                    canvas.width = image.naturalWidth;
                    canvas.height = image.naturalHeight;
                    const context = canvas.getContext("2d");
                    if (!context || canvas.width === 0 || canvas.height === 0) {
                        resolve(null);
                        return;
                    }
                    context.drawImage(image, 0, 0);
                    const data = canvas.toDataURL("image/png");
                    resolve(data.startsWith("data:image/png;base64,") ? data.slice("data:image/png;base64,".length) : null);
                } catch {
                    resolve(null);
                }
            };
            image.onerror = () => resolve(null);
            image.src = url;
        } catch {
            resolve(null);
        }
    });
}

/**
 * Fill the overlay cache from the Steam page. The images are already in the CEF
 * cache (the panel draws them), so this normally costs no network; the backend
 * validates and writes the bytes, and the overlay only reads them.
 */
export async function cacheOverlayIcons(
    exePath: string,
    steamAppId: number,
    achievements: OverlayIconSource[],
    missing: string[],
): Promise<number> {
    if (!exePath || missing.length === 0) {
        return 0;
    }
    const sources = new Map(achievements.map((item) => [item.apiname, item]));
    const pending: Array<{ name: string; data: string }> = [];
    let stored = 0;
    for (const name of missing.slice(0, 500)) {
        const source = sources.get(name);
        if (!source) {
            continue;
        }
        const url = source.icon || source.icongray || "";
        const data = await fetchIconBase64(url);
        if (!data) {
            continue;
        }
        pending.push({ name, data });
        if (pending.length >= 5) {
            const result = await storeOverlayIcons(exePath, steamAppId, pending.splice(0));
            stored += result.stored;
        }
    }
    if (pending.length > 0) {
        const result = await storeOverlayIcons(exePath, steamAppId, pending);
        stored += result.stored;
    }
    return stored;
}

/**
 * A stable fingerprint of the icon-bearing fields, so a changed achievement
 * list re-syncs the manifest instead of staying on the first snapshot forever.
 */
export function overlayIconSignature(appid: number, achievements: OverlayIconSource[]): string {
    let hash = 2166136261;
    for (const achievement of achievements) {
        const text = achievement.apiname + "|" + (achievement.icon || "") + "|" + (achievement.displayName || "");
        for (let index = 0; index < text.length; index += 1) {
            hash ^= text.charCodeAt(index);
            hash = Math.imul(hash, 16777619);
        }
    }
    return appid + ":" + achievements.length + ":" + (hash >>> 0).toString(16);
}

export async function removeOverlay(exePath: string, options?: { keepIcons?: boolean }): Promise<boolean> {
    try {
        const payload: Record<string, unknown> = { exePath };
        if (options?.keepIcons) {
            payload.keepIcons = true;
        }
        const answer = parseObject(await Promise.resolve(overlay_remove({ payload: JSON.stringify(payload) })));
        return answer?.ok === true;
    } catch {
        return false;
    }
}

/** One shortcut the bulk actions can reach. */
export type OverlayBulkGame = {
    appid: number;
    name: string;
    /** The shortcut's exe path; an empty string means the shortcut has none. */
    exePath: string;
    /** The matched Steam AppID, or null when the shortcut is not matched. */
    steamAppId: number | null;
};

export type OverlayBulkResult = {
    /** Games the action reached. */
    done: number;
    /** Games skipped because they have no exe or no Steam match. */
    skipped: number;
    /** Games the backend refused; the first few names are in `reasons`. */
    failed: number;
    reasons: string[];
};

function bulkResult(): OverlayBulkResult {
    return { done: 0, skipped: 0, failed: 0, reasons: [] };
}

function noteFailure(result: OverlayBulkResult, name: string): void {
    result.failed += 1;
    if (result.reasons.length < 3) {
        result.reasons.push(name);
    }
}

/**
 * Remove the in-game overlay from every game in `games`. The icons are kept by
 * default: they are per achievement and re-downloading them is the expensive
 * part of a reinstall.
 */
export async function removeOverlayEverywhere(
    games: OverlayBulkGame[],
    onProgress?: (done: number, total: number) => void,
): Promise<OverlayBulkResult> {
    const result = bulkResult();
    let index = 0;
    for (const game of games) {
        index += 1;
        if (!game.exePath) {
            result.skipped += 1;
        } else if (await removeOverlay(game.exePath, { keepIcons: true })) {
            result.done += 1;
        } else {
            noteFailure(result, game.name);
        }
        onProgress?.(index, games.length);
    }
    return result;
}

/**
 * Install the in-game overlay into every game in `games`. A shortcut without a
 * matched Steam AppID is skipped: the overlay needs the real AppID for the
 * store, the icons and the achievement schema.
 */
export async function installOverlayEverywhere(
    games: OverlayBulkGame[],
    options: { language: string; sound: boolean },
    onProgress?: (done: number, total: number) => void,
): Promise<OverlayBulkResult> {
    const result = bulkResult();
    let index = 0;
    for (const game of games) {
        index += 1;
        if (!game.exePath || game.steamAppId === null) {
            result.skipped += 1;
        } else {
            const installed = await installOverlay({
                exePath: game.exePath,
                appid: game.appid,
                steamAppId: game.steamAppId,
                gameName: game.name,
                language: options.language,
                sound: options.sound,
            });
            if (installed.ok) {
                result.done += 1;
            } else {
                noteFailure(result, game.name);
            }
        }
        onProgress?.(index, games.length);
    }
    return result;
}

export async function testOverlay(exePath: string): Promise<boolean> {
    try {
        const answer = parseObject(await Promise.resolve(overlay_test({ payload: JSON.stringify({ exePath }) })));
        return answer?.ok === true;
    } catch {
        return false;
    }
}

/**
 * The right-column overlay card is developer-only information for most players,
 * so the panel can fold it into one row. The choice is a per-client preference,
 * not plugin config: a missing or broken localStorage keeps the card expanded.
 */
export const OVERLAY_CARD_KEY = "steam-shortcut-news.overlay-card-hidden";

export function loadOverlayCardHidden(): boolean {
    try {
        return localStorage.getItem(OVERLAY_CARD_KEY) === "1";
    } catch {
        return false;
    }
}

export function saveOverlayCardHidden(hidden: boolean): void {
    try {
        localStorage.setItem(OVERLAY_CARD_KEY, hidden ? "1" : "0");
    } catch {
        // storage is optional; the card simply keeps its expanded default
    }
}
