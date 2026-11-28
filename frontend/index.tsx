import { definePlugin, IconsModule, routerHook, type Plugin } from "@steambrew/client";
import { useEffect } from "react";
import { fetchContext, fetchNews } from "./api";
import { AppPageNewsCard } from "./app-card";
import { log_frontend } from "./backend";
import { getShortcuts } from "./library";
import { ShortcutNewsPage } from "./page";
import { resolveShortcut } from "./resolve";
import { SettingsContent } from "./settings";
import { loadConfig } from "./store";

const ROUTE = "/shortcut-news";

/** The runtime reads `title` to register the plugin panel, the bundled typings do not declare it yet. */
type PanelPlugin = Plugin & { title: string };

async function log(message: string): Promise<void> {
    try {
        await log_frontend({ msg: message });
    } catch {
        // backend logging is best effort, never break the UI over it
    }
}

/**
 * Runs the whole chain once at startup: context, name matching, news request.
 * The result goes to the Steam console, which is the only log that survives outside the plugin.
 */
async function startupProbe(): Promise<void> {
    try {
        const shortcuts = getShortcuts();
        console.log("[shortcut-news] probe: shortcuts =", shortcuts.length);
        const first = shortcuts[0];
        if (!first) {
            return;
        }

        const config = loadConfig();
        const context = await fetchContext();
        console.log(
            "[shortcut-news] probe: steamid",
            context?.steamid64 ?? "none",
            "api key:",
            config.apiKey ? "set" : "missing",
        );

        const mapping = await resolveShortcut(first, config, context);
        console.log(
            "[shortcut-news] probe: match",
            first.name,
            "->",
            mapping ? `${mapping.name} (${mapping.steamAppId})` : "no match",
        );
        if (!mapping) {
            return;
        }

        const news = await fetchNews(mapping.steamAppId, config.language, 3);
        console.log("[shortcut-news] probe: news items", news.length, news[0]?.title ?? "");
    } catch (error) {
        console.error("[shortcut-news] probe failed", error);
    }
}

type ReactDomLike = {
    createRoot?: (node: Element) => { render: (element: JSX.Element) => void };
};

/**
 * Millennium's global components did not show up in the library window on this client,
 * so the card gets its own root in the document, the same way steam-easygrid mounts its buttons.
 */
function mountAppPageCard(): void {
    try {
        const existing = document.getElementById("shortcut-news-card-root");
        if (existing) {
            existing.remove();
        }

        const host = document.createElement("div");
        host.id = "shortcut-news-card-root";
        document.body.appendChild(host);

        const reactDom = (window as unknown as { SP_REACTDOM?: ReactDomLike }).SP_REACTDOM;
        if (!reactDom?.createRoot) {
            console.error("[shortcut-news] SP_REACTDOM.createRoot is missing, the card cannot be mounted");
            return;
        }

        reactDom.createRoot(host).render(<AppPageNewsCard />);
        console.log("[shortcut-news] card root mounted");
    } catch (error) {
        console.error("[shortcut-news] could not mount the card root", error);
    }
}

const SettingsPanel = () => {
    useEffect(() => {
        console.log("[shortcut-news] settings panel mounted");
        void log("settings panel mounted");
    }, []);

    return (
        <div style={{ padding: "16px", color: "#b8b6b4" }}>
            <h2 style={{ marginTop: 0, color: "#ffffff" }}>Shortcut News</h2>
            <p style={{ marginTop: 0 }}>
                News and achievements for non-Steam shortcuts. News are public, achievements need a Steam Web API key.
            </p>
            <SettingsContent />
        </div>
    );
};

export default definePlugin(() => {
    void log("plugin registered");
    console.log("[shortcut-news] plugin registered");

    try {
        routerHook.addRoute(ROUTE, ShortcutNewsPage);
        console.log("[shortcut-news] route registered", ROUTE);
    } catch (error) {
        console.error("[shortcut-news] could not register route", error);
        void log(`could not register route: ${String(error)}`);
    }

    mountAppPageCard();

    setTimeout(() => {
        void startupProbe();
    }, 3000);

    const plugin: PanelPlugin = {
        title: "Shortcut News",
        icon: <IconsModule.Settings />,
        content: <SettingsPanel />,
        onDismount() {
            try {
                routerHook.removeRoute(ROUTE);
            } catch {
                // route was never registered
            }
            void log("plugin dismounted");
        },
    };

    return plugin;
});
