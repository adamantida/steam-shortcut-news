import { Navigation } from "@steambrew/client";
import { rememberSelection } from "./selection";

export const NEWS_ROUTE = "/shortcut-news";
export const API_KEY_URL = "https://steamcommunity.com/dev/apikey";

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

export function openStorePage(steamAppId: number): void {
    if (Number.isSafeInteger(steamAppId) && steamAppId > 0) {
        openExternal("https://store.steampowered.com/app/" + String(steamAppId));
    }
}

export function navigateTo(route: string): void {
    try {
        Navigation.Navigate(route);
    } catch {
        // the router may not be mounted yet
    }
}

/** Open the full page, optionally preselecting the shortcut the card showed. */
export function openNewsPage(appid?: number | null): void {
    rememberSelection(appid);
    navigateTo(NEWS_ROUTE);
}
