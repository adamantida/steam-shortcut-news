import { definePlugin, IconsModule, Millennium, routerHook, type Plugin } from "@steambrew/client";
import { useEffect } from "react";
import { fetchContext, fetchNews } from "./api";
import { AppPageNewsCard, currentAppId, dumpAppPageDom } from "./app-card";
import { log_frontend } from "./backend";
import { getShortcuts, isShortcut } from "./library";
import { ShortcutNewsPage } from "./page";
import { resolveShortcut } from "./resolve";
import { SettingsContent } from "./settings";
import { loadConfig } from "./store";

const ROUTE = "/shortcut-news";

type ReactRoot = { render: (element: JSX.Element) => void; unmount?: () => void };
type ReactDomLike = { createRoot?: (node: Element) => ReactRoot };
type WindowInfo = { m_strName?: string; m_popup?: { document?: Document } };

/** The runtime reads `title` to register the plugin panel, the bundled typings do not declare it yet. */
type PanelPlugin = Plugin & { title: string };

let libraryDocument: Document | null = null;
let inlineHost: HTMLElement | null = null;
let inlineRoot: ReactRoot | null = null;
let placeholderEl: HTMLElement | null = null;
let floatingHost: HTMLElement | null = null;
let floatingRoot: ReactRoot | null = null;
let placedFor: number | null = null;
const dumpedPages = new Set<number>();

function reactDom(): ReactDomLike | undefined {
    return (window as unknown as { SP_REACTDOM?: ReactDomLike }).SP_REACTDOM;
}

/**
 * The app page of a shortcut shows a dashed "some information is missing" box where a real
 * game shows its news. Finding it by that dashed border avoids depending on Steam's class names.
 */
function findPlaceholder(doc: Document): HTMLElement | null {
    try {
        const view = doc.defaultView;
        for (const node of Array.from(doc.querySelectorAll<HTMLElement>("div"))) {
            const rect = node.getBoundingClientRect();
            if (rect.width < 200 || rect.height < 40) {
                continue;
            }
            const style = view?.getComputedStyle(node);
            if (style && style.borderStyle.includes("dashed")) {
                return node;
            }
        }
    } catch {
        // a page that is being torn down can throw while walking it
    }
    return null;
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
    console.log("[shortcut-news] floating card mounted");
}

/** Puts the news block above the dashed placeholder, or falls back to the floating card. */
function updatePlacement(): void {
    const doc = libraryDocument ?? document;
    const appid = currentAppId();

    if (inlineHost && inlineHost.isConnected && placedFor === appid) {
        return;
    }

    unmountInline();
    placedFor = appid;

    if (appid === null || !isShortcut(appid)) {
        return;
    }

    const dom = reactDom();
    if (!dom?.createRoot) {
        console.error("[shortcut-news] SP_REACTDOM.createRoot is missing");
        return;
    }

    if (!dumpedPages.has(appid)) {
        dumpedPages.add(appid);
        dumpAppPageDom(doc);
    }

    const placeholder = placeholderEl?.isConnected ? placeholderEl : findPlaceholder(doc);
    if (placeholder) {
        placeholderEl = placeholder;
        // Turn the "some information is missing" box into the news container.
        placeholder.style.border = "none";
        placeholder.style.padding = "0";
        placeholder.style.background = "transparent";
        placeholder.style.minHeight = "0";
        for (const child of Array.from(placeholder.children)) {
            (child as HTMLElement).style.display = "none";
        }

        const host = doc.createElement("div");
        host.id = "shortcut-news-inline";
        placeholder.appendChild(host);
        inlineHost = host;
        inlineRoot = dom.createRoot(host);
        inlineRoot.render(<AppPageNewsCard inline />);
        unmountFloating();
        console.log("[shortcut-news] inline block placed inside the placeholder");
        return;
    }

    console.log("[shortcut-news] no placeholder on this page, keeping the floating card");
    mountFloating(doc);
}

function startPlacementWatcher(): void {
    const tick = (): void => updatePlacement();
    tick();
    setInterval(tick, 2000);
}

/** Runs the whole chain once at startup, so the log shows where it stops. */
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
    console.log("[shortcut-news] plugin registered");

    try {
        routerHook.addRoute(ROUTE, ShortcutNewsPage);
        console.log("[shortcut-news] route registered", ROUTE);
    } catch (error) {
        console.error("[shortcut-news] could not register route", error);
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
            console.log("[shortcut-news] library document captured from", name);
            startPlacementWatcher();
        });
    } catch (error) {
        console.error("[shortcut-news] could not hook window creation", error);
    }

    // If the window hook never fires, the main document is still worth trying.
    setTimeout(() => {
        if (!libraryDocument) {
            console.log("[shortcut-news] no library window yet, using the main document");
            libraryDocument = document;
            startPlacementWatcher();
        }
    }, 5000);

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
            unmountInline();
            unmountFloating();
            void log("plugin dismounted");
        },
    };

    return plugin;
});
