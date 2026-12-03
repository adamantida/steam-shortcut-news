import { Navigation } from "@steambrew/client";
import { rememberSelection, rememberTab } from "./selection";

export const NEWS_ROUTE = "/shortcut-news";
export const API_KEY_URL = "https://steamcommunity.com/dev/apikey";
/** The official Goldberg page; its Latest Build archive contains the experimental DLL. */
export const GOLDBERG_URL = "https://mr_goldberg.gitlab.io/goldberg_emulator/";
/** Rebuilds a crack config from clean game files; the panel points to it when RUNE has no list. */
export const STEAMAUTOCRACK_URL = "https://github.com/SteamAutoCracks/Steam-auto-crack";

/** Steam keeps links inside the client, so the system browser is the sane target. */
export function openExternal(url: string): void {
    const target = (url || "").trim();
    if (!/^https?:\/\//i.test(target) && !/^steam:\/\//i.test(target)) {
        return;
    }

    try {
        const client = (window as unknown as {
            SteamClient?: { System?: { OpenInSystemBrowser?: (href: string) => void } };
        }).SteamClient;
        if (client?.System?.OpenInSystemBrowser) {
            client.System.OpenInSystemBrowser(target);
            return;
        }
    } catch {
        // fall through to a browser tab
    }

    try {
        window.open(target, "_blank");
    } catch {
        // a locked-down webview may refuse both paths
    }
}

export function navigateTo(route: string): void {
    try {
        Navigation.Navigate(route);
    } catch {
        // the router may not be mounted yet
    }
}

/** Open the full page on News, optionally preselecting the shortcut the card showed. */
export function openNewsPage(appid?: number | null): void {
    rememberSelection(appid);
    rememberTab("news");
    navigateTo(NEWS_ROUTE);
}

/** Open the full page directly on the Achievements tab for one shortcut. */
export function openAchievementsPage(appid?: number | null): void {
    rememberSelection(appid);
    rememberTab("achievements");
    navigateTo(NEWS_ROUTE);
}

/** Open the full page directly on the Updates tab for one shortcut. */
export function openUpdatesPage(appid?: number | null): void {
    rememberSelection(appid);
    rememberTab("updates");
    navigateTo(NEWS_ROUTE);
}
