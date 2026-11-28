import { definePlugin, IconsModule, Millennium, routerHook, type Plugin } from "@steambrew/client";
import { useEffect } from "react";
import { AppPageNewsCard } from "./components/app-card";
import { ShortcutNewsPage } from "./components/page";
import { SettingsContent } from "./components/settings";
import { log_frontend } from "./core/backend";
import { debugLog, reportError, warn } from "./core/debug";
import { findPlaceholder, preparePlaceholder } from "./core/dom";
import { isShortcut } from "./core/library";
import { currentAppId } from "./core/router";

const ROUTE = "/shortcut-news";
const PLACEMENT_INTERVAL_MS = 2000;

type ReactRoot = { render: (element: JSX.Element) => void; unmount?: () => void };
type ReactDomLike = { createRoot?: (node: Element) => ReactRoot };
type WindowInfo = { m_strName?: string; m_popup?: { document?: Document } };

/** The runtime reads `title` to register the plugin panel, the bundled typings do not declare it yet. */
type PanelPlugin = Plugin & { title: string };

let libraryDocument: Document | null = null;
let inlineHost: HTMLElement | null = null;
let inlineRoot: ReactRoot | null = null;
let floatingHost: HTMLElement | null = null;
let floatingRoot: ReactRoot | null = null;
let placeholderElement: HTMLElement | null = null;
let placementMadeFor: number | null = null;

function reactDom(): ReactDomLike | undefined {
    return (window as unknown as { SP_REACTDOM?: ReactDomLike }).SP_REACTDOM;
}

function unmountInline(): void {
    if (inlineRoot) {
        try {
            inlineRoot.unmount?.();
        } catch {
            // the node was already removed by Steam
        }
        inlineRoot = null;
    }
    if (inlineHost) {
        inlineHost.remove();
        inlineHost = null;
    }
}

function unmountFloating(): void {
    if (floatingRoot) {
        try {
            floatingRoot.unmount?.();
        } catch {
            // ignore
        }
        floatingRoot = null;
    }
    if (floatingHost) {
        floatingHost.remove();
        floatingHost = null;
    }
}

function mountFloating(doc: Document): void {
    if (floatingRoot) {
        return;
    }
    const dom = reactDom();
    if (!dom?.createRoot) {
        return;
    }
    const host = doc.createElement("div");
    host.id = "shortcut-news-floating";
    doc.body.appendChild(host);
    floatingHost = host;
    floatingRoot = dom.createRoot(host);
    floatingRoot.render(<AppPageNewsCard />);
    debugLog("floating card mounted");
}

function mountInline(doc: Document, container: HTMLElement): void {
    const dom = reactDom();
    if (!dom?.createRoot) {
        reportError("SP_REACTDOM.createRoot is missing, the news block cannot be mounted");
        return;
    }

    preparePlaceholder(container);

    const host = doc.createElement("div");
    host.id = "shortcut-news-inline";
    container.appendChild(host);
    inlineHost = host;
    inlineRoot = dom.createRoot(host);
    inlineRoot.render(<AppPageNewsCard inline />);
    unmountFloating();
    debugLog("news block placed inside the page");
}

/** Places the news where a real game shows it, or falls back to the floating card. */
function updatePlacement(): void {
    const doc = libraryDocument ?? document;
    const appid = currentAppId();

    if (inlineHost && inlineHost.isConnected && placementMadeFor === appid) {
        return;
    }

    unmountInline();
    placementMadeFor = appid;

    if (appid === null || !isShortcut(appid)) {
        return;
    }

    const container = placeholderElement?.isConnected ? placeholderElement : findPlaceholder(doc);
    if (container) {
        placeholderElement = container;
        mountInline(doc, container);
        return;
    }

    warn("no placeholder on this page, keeping the floating card");
    mountFloating(doc);
}

function startPlacementWatcher(): void {
    updatePlacement();
    setInterval(updatePlacement, PLACEMENT_INTERVAL_MS);
}

async function log(message: string): Promise<void> {
    try {
        await log_frontend({ msg: message });
    } catch {
        // backend logging is best effort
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
    debugLog("plugin registered");

    try {
        routerHook.addRoute(ROUTE, ShortcutNewsPage);
        debugLog("route registered", ROUTE);
    } catch (error) {
        reportError("could not register the route", error);
    }

    try {
        Millennium.AddWindowCreateHook((info: WindowInfo) => {
            const name = info?.m_strName ?? "";
            if (!name.startsWith("SP Desktop")) {
                return;
            }
            const doc = info.m_popup?.document;
            if (!doc) {
                return;
            }
            libraryDocument = doc;
            debugLog("library document captured from", name);
            startPlacementWatcher();
        });
    } catch (error) {
        reportError("could not hook window creation", error);
    }

    // If the window hook never fires, the main document is still worth trying.
    setTimeout(() => {
        if (!libraryDocument) {
            libraryDocument = document;
            startPlacementWatcher();
        }
    }, 5000);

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
            unmountInline();
            unmountFloating();
            void log("plugin dismounted");
        },
    };

    return plugin;
});
