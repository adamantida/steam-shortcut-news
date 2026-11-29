import type { ApiFailure } from "./errors";
import type { ProgressSource } from "./steam";

/** User-facing labels, kept in one place so the card, page and settings agree. */
export const STRINGS = {
    pluginTitle: "Shortcut News",
    news: "News",
    updates: "Updates",
    achievements: "Achievements",
    refresh: "Refresh",
    retry: "Retry",
    more: "More",
    less: "Less",
    setAppId: "Set AppID",
    clearMatch: "Clear match",
    rescan: "Rescan shortcuts",
    openPage: "Open page",
    openKeyPage: "Get a key",
    allNews: "All news and achievements",
    noKeyShort: "Add a Steam Web API key to see achievements.",
    noKeyLong: "News works without a key. Create a free key at steamcommunity.com/dev/apikey and paste it into Shortcut News settings.",
    hiddenAchievement: "Hidden achievement",
    noNews: "Steam has no news for this game right now.",
    noUpdates: "No update announcements in the recent news feed. The News tab may still have something.",
    noAchievements: "Steam has no achievements for this game.",
    unknownGame: "This game is not linked to a Steam page yet.",
};

/** One human sentence for an API failure; null-safe so it can sit directly in JSX. */
export function failureText(failure: ApiFailure | null | undefined): string {
    if (!failure) {
        return "";
    }
    switch (failure.kind) {
        case "auth":
            return "Steam rejected the API key. Check it in the plugin settings.";
        case "privacy":
            return "Steam keeps this profile or game private, so it will not share progress.";
        case "rate":
            return "Steam is rate limiting requests. Wait a minute and try again.";
        case "server":
            return "Steam is unavailable right now. Try again later.";
        case "network":
            return "Steam did not answer. Check the connection and try again.";
        case "no-context":
            return "The Steam account could not be found. Is the client signed in?";
        case "parse":
            return "Steam sent an answer the plugin could not read.";
        case "http":
            return failure.message || "Steam refused the request.";
        default:
            return failure.message || "Steam request failed.";
    }
}

/** owned is tri-state: false = not in the library, null = unknown, true = in the library. */
export function ownedText(owned: boolean | null): string | null {
    if (owned === false) {
        return "This game is not in your Steam library. The achievement list is still available, but this account has no progress for it.";
    }
    if (owned === null) {
        return "The plugin could not check your Steam library (it may be private), so ownership and personal progress are unknown.";
    }
    return null;
}

export function progressSummary(source: ProgressSource | null, unlocked: number, total: number): string {
    if (total <= 0) {
        return "";
    }
    if (source === null) {
        return "Achievement list only — personal progress is unavailable.";
    }
    const suffix = source === "emulator" ? " unlocked locally" : " unlocked";
    return String(unlocked) + " of " + String(total) + suffix;
}

const SOURCE_LABELS: Record<string, string> = {
    gse: "GSE",
    goldberg: "Goldberg",
    rune: "RUNE",
    codex: "CODEX",
    onlinefix: "OnlineFix",
};

export function sourceLabel(source: string): string {
    const key = (source || "").toLowerCase();
    return SOURCE_LABELS[key] ?? (source || "local store");
}

export function emulatorBadgeText(source: string): string {
    return "Local — " + sourceLabel(source) + ", not Steam";
}
