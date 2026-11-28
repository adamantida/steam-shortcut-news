import { definePlugin, IconsModule, routerHook, type Plugin } from "@steambrew/client";
import { useEffect } from "react";
import { log_frontend } from "./backend";
import { ShortcutNewsPage } from "./page";
import { SettingsContent } from "./settings";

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

const SettingsPanel = () => {
    useEffect(() => {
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

    try {
        routerHook.addRoute(ROUTE, ShortcutNewsPage);
        console.log("[shortcut-news] route registered", ROUTE);
    } catch (error) {
        console.error("[shortcut-news] could not register route", error);
        void log(`could not register route: ${String(error)}`);
    }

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
