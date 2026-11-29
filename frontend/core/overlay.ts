import {
    overlay_install,
    overlay_migrate_achievements,
    overlay_migrate_saves,
    overlay_remove,
    overlay_status,
    overlay_test,
} from "./backend";

/** One emulator save root: the `remote` folder below its store. */
export type OverlaySaveStore = {
    key: string;
    path: string;
    exists: boolean;
    files: number;
    bytes: number;
};

export type OverlaySaves = {
    target: OverlaySaveStore | null;
    sources: OverlaySaveStore[];
};

/** Which emulator store currently owns the achievement progress. */
export type OverlayAchievements = {
    source: string;
    entries: number;
    sources: string[];
};

export type OverlayStatus = {
    ok: boolean;
    installed: boolean;
    dllPresent: boolean;
    configPresent: boolean;
    gseExperimental: boolean;
    loadDir: string;
    renderer?: "dx12" | "unknown";
    saves?: OverlaySaves;
    achievements?: OverlayAchievements;
    reason?: string;
};

/** True only when the game's steam_api DLL is readable but has no load_dlls hook. */
export function overlayNeedsExperimental(status: OverlayStatus | null): boolean {
    return status !== null && status.ok === true && status.gseExperimental !== true;
}

/** True when the backend found strong D3D12 markers in the game folder. */
export function overlayIsDx12(status: OverlayStatus | null): boolean {
    return status !== null && status.renderer === "dx12";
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

export type OverlayInstallResult = {
    ok: boolean;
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

function parse(value: unknown): Record<string, unknown> | null {
    const raw = typeof value === "string" ? JSON.parse(value) : value;
    return raw !== null && typeof raw === "object" ? (raw as Record<string, unknown>) : null;
}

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
    return { target, sources };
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

export async function overlayStatus(exePath: string, steamAppId?: number | null): Promise<OverlayStatus | null> {
    if (!exePath) {
        return null;
    }
    try {
        const payload: Record<string, unknown> = { exePath };
        if (steamAppId !== undefined && steamAppId !== null) {
            payload.steamAppId = steamAppId;
        }
        const answer = parse(await Promise.resolve(overlay_status({ payload: JSON.stringify(payload) })));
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
        const answer = parse(await Promise.resolve(overlay_install({ payload: JSON.stringify(request) })));
        return {
            ok: answer?.ok === true,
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

/** Copy the old RUNE/CODEX/GSE saves into the Goldberg store before the game runs. */
export async function migrateOverlaySaves(
    exePath: string,
    steamAppId: number,
    from: string,
): Promise<OverlayMigrationResult> {
    try {
        const answer = parse(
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
        const answer = parse(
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

export async function removeOverlay(exePath: string): Promise<boolean> {
    try {
        const answer = parse(await Promise.resolve(overlay_remove({ payload: JSON.stringify({ exePath }) })));
        return answer?.ok === true;
    } catch {
        return false;
    }
}

export async function testOverlay(exePath: string): Promise<boolean> {
    try {
        const answer = parse(await Promise.resolve(overlay_test({ payload: JSON.stringify({ exePath }) })));
        return answer?.ok === true;
    } catch {
        return false;
    }
}
