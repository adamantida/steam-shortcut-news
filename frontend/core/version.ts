/**
 * Version records for the Updates tab (#29).
 *
 * The record is what the player says they run (a label like "1.2.3" plus the
 * SteamDB build it corresponds to); the latest build comes from SteamDB. The
 * comparison is deliberately numeric: build ids are numbers that keep growing,
 * and a string compare would call build 9999 newer than 10000.
 */
import type { PatchNote } from "./rss";

/** One saved version, as version_list answers it. */
export type VersionRecord = {
    /** Shortcut AppID the record belongs to. */
    appid: number;
    /** Player-visible label ("1.2.3", "v1.0"), may be empty. */
    label: string;
    /** SteamDB build the player is on; "" when only a label is known. */
    buildId: string;
    /** Unix seconds of the last check, 0 when never checked. */
    checkedAt: number;
    /** Last build a toast was shown for, so the same update is announced once. */
    notifiedBuild: string;
};

/**
 * "current"   - the saved build is the latest known one (or no build was saved),
 * "update"    - SteamDB has a newer build than the saved one,
 * "manual"    - the player saved a version but there is no latest build to compare,
 * "unknown"   - nothing is saved and nothing could be fetched.
 */
export type VersionState = "current" | "update" | "unknown" | "manual";

/** Digits only, without leading zeros; "" when the value carries no build. */
export function normalizeBuildId(value: string | null | undefined): string {
    const digits = (typeof value === "string" ? value : String(value ?? "")).replace(/\D+/g, "");
    return digits.replace(/^0+/, "");
}

/** -1, 0 or 1; numeric, so build 9999 sorts below build 10000. */
export function compareBuildIds(a: string | null | undefined, b: string | null | undefined): number {
    const left = normalizeBuildId(a);
    const right = normalizeBuildId(b);
    if (left === right) {
        return 0;
    }
    // A shorter number is always smaller once the zeros are gone.
    if (left.length !== right.length) {
        return left.length < right.length ? -1 : 1;
    }
    return left < right ? -1 : 1;
}

/** The four states the tab paints; see VersionState. */
/**
 * The build the player says they run. A numeric label is itself a build id
 * (22885603); any other label (1.5.26) means the latest build SteamDB reported,
 * or the previous record when SteamDB did not answer.
 */
export function buildIdForLabel(
    label: string,
    latestBuildId: string | null | undefined,
    previousBuildId: string | null | undefined,
): string {
    const typed = (label || "").trim();
    if (/^\d{5,}$/.test(typed)) {
        return typed;
    }
    const latest = normalizeBuildId(latestBuildId);
    if (latest) {
        return latest;
    }
    return normalizeBuildId(previousBuildId);
}

export function versionState(
    record: VersionRecord | null | undefined,
    latestBuildId: string | null | undefined,
): VersionState {
    if (!record) {
        return "unknown";
    }
    const latest = normalizeBuildId(latestBuildId);
    // A numeric label is the build the player typed, even on a record saved
    // before 0.9.17 stored it as the latest build.
    const fromLabel = /^\d{5,}$/.test((record.label || "").trim()) ? normalizeBuildId(record.label) : "";
    const current = fromLabel || normalizeBuildId(record.buildId);
    if (!latest) {
        // SteamDB said nothing: the saved record is all we have, so it is "manual",
        // never a made-up "current".
        return "manual";
    }
    if (!current) {
        // No saved build means "whatever SteamDB last saw" — no false update badge.
        return "current";
    }
    return compareBuildIds(current, latest) >= 0 ? "current" : "update";
}

/** "1.2.3", or "build 27045800" when only the build is known; "" when nothing is. */
export function formatVersionLabel(record: VersionRecord | null | undefined): string {
    if (!record) {
        return "";
    }
    const label = (record.label || "").trim();
    if (label) {
        return label;
    }
    const build = normalizeBuildId(record.buildId);
    return build ? "build " + build : "";
}

/** The newest build in a patch-note list, or null when no entry carried one. */
export function latestBuildOf(notes: PatchNote[]): PatchNote | null {
    let latest: PatchNote | null = null;
    for (const note of notes) {
        if (!note.buildId) {
            continue;
        }
        if (!latest || compareBuildIds(note.buildId, latest.buildId) > 0) {
            latest = note;
        }
    }
    return latest;
}
