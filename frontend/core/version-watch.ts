/**
 * Background build checks (#29).
 *
 * The page compares a saved version record with SteamDB on demand; this module
 * does the same every 30 minutes so a player who never opens the tab still gets
 * one neutral toast when a new build lands. The backend keeps the records, so
 * the check survives a Steam restart without any localStorage of its own.
 */
import { fetchPatchNotes } from "./api";
import { version_get, version_list, version_set } from "./backend";
import { debugLog, reportError } from "./debug";
import { getAppName } from "./library";
import { loadMapping } from "./store";
import { emitUpdate, type UpdateEvent } from "./unlocks";
import { compareBuildIds, latestBuildOf, normalizeBuildId, type VersionRecord } from "./version";

/** The interval the brief asks for; a manual refresh does not wait for it. */
export const VERSION_CHECK_INTERVAL_MS = 30 * 60 * 1000;

/** Fields version_set may change; everything else keeps its stored value. */
export type VersionPatch = {
    label?: string;
    buildId?: string;
    checkedAt?: number;
    notifiedBuild?: string;
};

function parse(value: unknown): Record<string, unknown> | null {
    try {
        const raw = typeof value === "string" ? (JSON.parse(value) as unknown) : value;
        return raw !== null && typeof raw === "object" ? (raw as Record<string, unknown>) : null;
    } catch {
        return null;
    }
}

function asText(value: unknown): string {
    return typeof value === "string" ? value : "";
}

function asNumber(value: unknown): number {
    return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : 0;
}

/** One stored record; null when the answer has no usable AppID. */
function asRecord(value: unknown): VersionRecord | null {
    if (!value || typeof value !== "object") {
        return null;
    }
    const raw = value as Record<string, unknown>;
    const appid = typeof raw.appid === "number" && Number.isSafeInteger(raw.appid) && raw.appid > 0 ? raw.appid : 0;
    if (appid === 0) {
        return null;
    }
    return {
        appid,
        label: asText(raw.label),
        buildId: asText(raw.buildId),
        checkedAt: asNumber(raw.checkedAt),
        notifiedBuild: asText(raw.notifiedBuild),
    };
}

/** The saved version for one shortcut, or null when the backend cannot answer. */
export async function readVersion(appid: number): Promise<VersionRecord | null> {
    if (!Number.isSafeInteger(appid) || appid <= 0) {
        return null;
    }
    try {
        const answer = parse(await Promise.resolve(version_get({ payload: JSON.stringify({ appid }) })));
        if (!answer || answer.ok !== true) {
            return null;
        }
        return asRecord(answer);
    } catch {
        return null;
    }
}

/** Every stored version record, or null when the backend cannot answer. */
export async function readVersionList(): Promise<VersionRecord[] | null> {
    try {
        const answer = parse(await Promise.resolve(version_list({ payload: "{}" })));
        if (!answer || answer.ok !== true || !Array.isArray(answer.versions)) {
            return null;
        }
        const records: VersionRecord[] = [];
        for (const item of answer.versions) {
            const record = asRecord(item);
            if (record) {
                records.push(record);
            }
        }
        return records;
    } catch {
        return null;
    }
}

/** Save (or update) one record. False when the backend refused or did not answer. */
export async function saveVersion(appid: number, patch: VersionPatch): Promise<boolean> {
    if (!Number.isSafeInteger(appid) || appid <= 0) {
        return false;
    }
    try {
        const payload = { appid, ...patch };
        const answer = parse(await Promise.resolve(version_set({ payload: JSON.stringify(payload) })));
        return answer !== null && answer.ok === true;
    } catch {
        return false;
    }
}

/**
 * Compare every saved record with its SteamDB feed and return the builds that
 * are newer than both the saved version and the last announced build. Only
 * records with a saved buildId are checked: without one there is nothing to
 * compare, and inventing "an update is available" for a fresh record would be
 * exactly the false positive the tab is supposed to avoid.
 *
 * This only finds updates; runVersionCheckOnce() announces them and writes the
 * announced build back, so a build nobody could hear is retried instead of
 * being silently marked as seen.
 */
export async function checkForUpdates(): Promise<UpdateEvent[]> {
    const records = await readVersionList();
    if (!records || records.length === 0) {
        return [];
    }

    const mapping = loadMapping();
    const updates: UpdateEvent[] = [];

    for (const record of records) {
        const current = normalizeBuildId(record.buildId);
        if (!current) {
            continue;
        }
        const mapped = mapping[String(record.appid)];
        if (!mapped || !Number.isSafeInteger(mapped.steamAppId) || mapped.steamAppId <= 0) {
            continue;
        }

        const result = await fetchPatchNotes(mapped.steamAppId, 10);
        if (result.error) {
            debugLog("version check: SteamDB failed", mapped.steamAppId);
            continue;
        }
        const latest = latestBuildOf(result.data);
        if (!latest || !latest.buildId) {
            continue;
        }
        if (compareBuildIds(latest.buildId, current) <= 0) {
            continue;
        }
        if (compareBuildIds(latest.buildId, record.notifiedBuild) <= 0) {
            continue;
        }

        updates.push({
            appid: record.appid,
            steamAppId: mapped.steamAppId,
            gameName: getAppName(record.appid) || mapped.name || String(record.appid),
            buildId: latest.buildId,
        });
    }

    return updates;
}

/**
 * One full pass: find updates, announce them, and only then remember the build
 * that was announced. A pass where the toast host is not mounted yet leaves the
 * record untouched, so the next pass can still tell the player.
 */
export async function runVersionCheckOnce(): Promise<number> {
    const updates = await checkForUpdates();
    let announced = 0;
    for (const update of updates) {
        if (!emitUpdate(update)) {
            continue;
        }
        announced += 1;
        // A failed write only means one extra toast after a restart.
        await saveVersion(update.appid, {
            notifiedBuild: update.buildId,
            checkedAt: Math.floor(Date.now() / 1000),
        });
    }
    return announced;
}

let timer: ReturnType<typeof setInterval> | null = null;

async function runCheck(): Promise<void> {
    try {
        await runVersionCheckOnce();
    } catch (error) {
        reportError("version check failed", error);
    }
}

/**
 * One check now and then every 30 minutes. Idempotent: a second call returns
 * the same stop function instead of starting a second timer.
 */
export function startVersionWatch(): () => void {
    if (timer !== null) {
        return stopVersionWatch;
    }
    void runCheck();
    const tick = (): void => {
        void runCheck();
    };
    timer = setInterval(tick, VERSION_CHECK_INTERVAL_MS);
    return stopVersionWatch;
}

export function stopVersionWatch(): void {
    if (timer !== null) {
        clearInterval(timer);
        timer = null;
    }
}
