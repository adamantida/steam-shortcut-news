import { definePlugin, IconsModule, Millennium, routerHook, type Plugin } from "@steambrew/client";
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

type WindowInfo = {
    m_strName?: string;
    m_popup?: { document?: Document };
};

const mountedDocuments = new WeakSet<Document>();

/**
 * The library lives in its own window, so the card is mounted into that window's document.
 * Millennium's global components did not appear there, the same way steam-easygrid mounts its buttons.
 */
function mountCardInto(doc: Document, label: string): void {
    try {
        if (mountedDocuments.has(doc)) {
            return;
        }

        const reactDom = (window as unknown as { SP_REACTDOM?: ReactDomLike }).SP_REACTDOM;
        if (!reactDom?.createRoot) {
            console.error("[shortcut-news] SP_REACTDOM.createRoot is missing, the card cannot be mounted");
            return;
        }

        mountedDocuments.add(doc);

        let host = doc.getElementById("shortcut-news-card-root");
        if (!host) {
            host = doc.createElement("div");
            host.id = "shortcut-news-card-root";
            doc.body.appendChild(host);
        }

        reactDom.createRoot(host).render(<AppPageNewsCard />);
        console.log("[shortcut-news] card root mounted into", label, "body children:", doc.body.childElementCount);

        setTimeout(() => {
            const root = doc.getElementById("shortcut-news-card-root");
            const card = root?.firstElementChild ?? null;
            const rect = card?.getBoundingClientRect();
            const body = doc.body ? getComputedStyle(doc.body) : null;
            console.log(
                "[shortcut-news] diag",
                label,
                JSON.stringify({
                    connected: root?.isConnected ?? false,
                    children: root?.childElementCount ?? -1,
                    rect: rect
                        ? { x: Math.round(rect.x), y: Math.round(rect.y), w: Math.round(rect.width), h: Math.round(rect.height) }
                        : null,
                    bodyOverflow: body?.overflow ?? "",
                    bodyTransform: body?.transform ?? "",
                }),
            );
        }, 8000);
    } catch (error) {
        console.error("[shortcut-news] could not mount the card root", label, error);
    }
}

function setupAppPageCard(): void {
    try {
        Millennium.AddWindowCreateHook((info: WindowInfo) => {
            console.log("[shortcut-news] window created:", info?.m_strName);
            if (info?.m_strName !== "SP Desktop_uid0") {
                return;
            }
            const doc = info.m_popup?.document;
            if (doc) {
                mountCardInto(doc, "library window");
            }
        });
    } catch (error) {
        console.error("[shortcut-news] could not hook window creation", error);
    }

    mountCardInto(document, "main window");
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

    setupAppPageCard();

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
