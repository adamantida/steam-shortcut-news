import { definePlugin, IconsModule, type Plugin } from "@steambrew/client";
import { useEffect } from "react";
import { log_frontend } from "./backend";

/** The runtime reads `title` to register the plugin panel, the bundled typings do not declare it yet. */
type PanelPlugin = Plugin & { title: string };

async function log(message: string): Promise<void> {
    try {
        await log_frontend({ msg: message });
    } catch {
        // backend logging is best effort, never break the UI over it
    }
}

const Placeholder = () => {
    useEffect(() => {
        void log("settings panel mounted");
    }, []);

    return (
        <div style={{ padding: "16px", lineHeight: 1.5 }}>
            <h2 style={{ marginTop: 0 }}>Shortcut News</h2>
            <p style={{ color: "#b8b6b4" }}>
                News and achievements for non-Steam shortcuts. First build, no data yet.
            </p>
        </div>
    );
};

export default definePlugin(() => {
    void log("plugin registered");

    const plugin: PanelPlugin = {
        title: "Shortcut News",
        icon: <IconsModule.Settings />,
        content: <Placeholder />,
        onDismount() {
            void log("plugin dismounted");
        },
    };

    return plugin;
});
