import { overlay_install, overlay_remove, overlay_status, overlay_test } from "./backend";

export type OverlayStatus = {
    ok: boolean;
    installed: boolean;
    dllPresent: boolean;
    configPresent: boolean;
    gseExperimental: boolean;
    loadDir: string;
    reason?: string;
};

/** True only when the game's steam_api DLL is readable but has no load_dlls hook. */
export function overlayNeedsExperimental(status: OverlayStatus | null): boolean {
    return status !== null && status.ok === true && status.gseExperimental !== true;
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
    dll?: string;
    config?: string;
    reason?: string;
};

function parse(value: unknown): Record<string, unknown> | null {
    const raw = typeof value === "string" ? JSON.parse(value) : value;
    return raw !== null && typeof raw === "object" ? (raw as Record<string, unknown>) : null;
}

export async function overlayStatus(exePath: string): Promise<OverlayStatus | null> {
    if (!exePath) {
        return null;
    }
    try {
        const answer = parse(await Promise.resolve(overlay_status({ payload: JSON.stringify({ exePath }) })));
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
            dll: typeof answer?.dll === "string" ? answer.dll : undefined,
            config: typeof answer?.config === "string" ? answer.config : undefined,
            reason: typeof answer?.reason === "string" ? answer.reason : undefined,
        };
    } catch {
        return { ok: false, gseExperimental: false, reason: "call-failed" };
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
