import { definePlugin, IconsModule, Millennium, routerHook, type Plugin } from "@steambrew/client";
import { useEffect, type ReactNode } from "react";
import { AchievementsSidePanel } from "./components/achievements-side-panel";
import { AppPageNewsCard } from "./components/app-card";
import { ErrorBoundary } from "./components/error-boundary";
import { HomeShelf } from "./components/home-shelf";
import { ShortcutNewsPage } from "./components/page";
import { SettingsContent } from "./components/settings";
import { UnlockToastHost } from "./components/unlock-toast";
import { log_frontend } from "./core/backend";
import { debugLog, info, reportError, warn } from "./core/debug";
import {
    CARD_ATTRIBUTE,
    findPlaceholder,
    markPlaceholder,
    restorePlaceholders,
    unmarkPlaceholder,
} from "./core/dom";
import { describeHomeLayout, findHomeContent, isHomeRoute } from "./core/home";
import { isShortcut } from "./core/library";
import { currentAppId, currentPathname } from "./core/router";
import {
    describeRightColumnLayout,
    describeSteamStyles,
    findRightColumnAnchor,
    getSteamAchievementStyles,
} from "./core/steam-layout";
import { LAYER, SPACE, TEXT } from "./core/theme";
import { ensureUiStyles, removeUiStyles } from "./core/ui-css";
import { useUiStrings } from "./core/use-language";
import { startVersionWatch, stopVersionWatch } from "./core/version-watch";

/** #20: the boundary's fallback is rendered in the client language. */
function LocalizedBoundary(props: { label: string; children?: ReactNode }): JSX.Element {
    const ui = useUiStrings();
    return (
        <ErrorBoundary label={props.label} fallbackText={ui.errorBoundary}>
            {props.children}
        </ErrorBoundary>
    );
}

const ROUTE = "/shortcut-news";
const PLACEMENT_INTERVAL_MS = 2000;
/** The page may still be rendering when the route changes; floating is the last resort. */
const MISSES_BEFORE_FLOATING = 3;
const LIBRARY_FALLBACK_DELAY_MS = 5000;
const INLINE_HOST_ID = "shortcut-news-inline";
const FLOATING_HOST_ID = "shortcut-news-floating";
const SIDE_HOST_ID = "shortcut-news-side";
const SHELF_HOST_ID = "shortcut-news-shelf";
const TOAST_HOST_ID = "shortcut-news-toast";
/** The home page renders a few ticks after the route change; warn only once it really failed. */
const SHELF_MISSES_BEFORE_WARN = 10;

type ReactRoot = { render: (element: JSX.Element) => void; unmount?: () => void };
type ReactDomLike = {
    createRoot?: (node: Element) => ReactRoot;
    /** Legacy ReactDOM entry point, still exposed by some client builds. */
    render?: (element: JSX.Element, node: Element) => void;
    unmountComponentAtNode?: (node: Element) => boolean;
};
type WindowInfo = { m_strName?: string; m_popup?: { document?: Document } };

/** The runtime reads `title` to register the plugin panel, the bundled typings do not declare it yet. */
type PanelPlugin = Plugin & { title: string };

let disposed = false;
let libraryDocument: Document | null = null;

let inlineHost: HTMLElement | null = null;
let inlineRoot: ReactRoot | null = null;
let inlinePlaceholder: HTMLElement | null = null;

let floatingHost: HTMLElement | null = null;
let floatingRoot: ReactRoot | null = null;

let sideHost: HTMLElement | null = null;
let sideRoot: ReactRoot | null = null;

let shelfHost: HTMLElement | null = null;
let shelfRoot: ReactRoot | null = null;
let shelfMisses = 0;
let shelfWarned = false;
/** One placement log line per route, so a missing shelf can be diagnosed. */
let lastLoggedPath: string | null = null;

let toastHost: HTMLElement | null = null;
let toastRoot: ReactRoot | null = null;
let sidePanelAnchorWarned = false;
let sidePanelAnchorAttempts = 0;

let placementMadeFor: number | null = null;
let placeholderMisses = 0;

let placementTimer: ReturnType<typeof setInterval> | null = null;
let fallbackTimer: ReturnType<typeof setTimeout> | null = null;
let reloadGuardInstalled = false;
let reloadGuardHandler: (() => void) | null = null;
let missingReactDomReported = false;

function reactDom(): ReactDomLike | undefined {
    return (window as unknown as { SP_REACTDOM?: ReactDomLike }).SP_REACTDOM;
}

/** React 18 `createRoot` when the client ships it, `SP_REACTDOM.render` as the legacy fallback. */
function createRoot(host: HTMLElement): ReactRoot | null {
    const dom = reactDom();
    if (dom?.createRoot) {
        try {
            const root = dom.createRoot(host);
            missingReactDomReported = false;
            return root;
        } catch (error) {
            reportError("SP_REACTDOM.createRoot failed, trying the legacy render", error);
        }
    }
    if (dom?.render) {
        const legacy = dom.render;
        missingReactDomReported = false;
        return {
            render: (element: JSX.Element) => legacy(element, host),
            unmount: () => {
                try {
                    dom.unmountComponentAtNode?.(host);
                } catch {
                    // the node was already removed by Steam
                }
            },
        };
    }
    return null;
}

function createMountHost(doc: Document, id: string): HTMLElement {
    const host = doc.createElement("div");
    host.id = id;
    host.setAttribute(CARD_ATTRIBUTE, "");
    // Steam's placeholder can be a flex item; without this a wide child (the
    // store-media row) makes the borrowed box wider than the page and clipped,
    // and a short tab makes the card shrink.
    host.style.minWidth = "0";
    host.style.width = "100%";
    host.style.boxSizing = "border-box";
    return host;
}

function reportMissingReactDom(): void {
    if (missingReactDomReported) {
        return;
    }
    missingReactDomReported = true;
    reportError("SP_REACTDOM exposes neither createRoot nor render, the news card cannot be mounted");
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
        try {
            inlineHost.remove();
        } catch {
            // already detached
        }
        inlineHost = null;
    }
    if (inlinePlaceholder) {
        unmarkPlaceholder(inlinePlaceholder);
        inlinePlaceholder = null;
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
        try {
            floatingHost.remove();
        } catch {
            // already detached
        }
        floatingHost = null;
    }
}


function unmountSidePanel(): void {
    // A3-11: the placement watcher calls this on every tick while the right
    // column is missing; only a real unmount has to re-render the inline card.
    const hadPanel = Boolean(sideRoot || sideHost);
    if (sideRoot) {
        try {
            sideRoot.unmount?.();
        } catch {
            // ignore
        }
        sideRoot = null;
    }
    if (sideHost) {
        try {
            sideHost.remove();
        } catch {
            // already detached
        }
        sideHost = null;
    }
    if (!hadPanel) {
        return;
    }
    try {
        renderInlineCard();
    } catch {
        // the inline card may already be gone
    }
}

function unmountHomeShelf(): void {
    if (shelfRoot) {
        try {
            shelfRoot.unmount?.();
        } catch {
            // ignore
        }
        shelfRoot = null;
    }
    if (shelfHost) {
        try {
            shelfHost.remove();
        } catch {
            // already detached
        }
        shelfHost = null;
    }
    shelfMisses = 0;
    shelfWarned = false;
}

function unmountToastHost(): void {
    if (toastRoot) {
        try {
            toastRoot.unmount?.();
        } catch {
            // the node was already removed by Steam
        }
        toastRoot = null;
    }
    if (toastHost) {
        try {
            toastHost.remove();
        } catch {
            // already detached
        }
        toastHost = null;
    }
}

/**
 * The toast host lives in the library document, so it survives page changes and
 * shows the unlock toast above whatever the user is looking at.
 */
function mountToastHost(doc: Document): void {
    if (disposed) {
        return;
    }
    if (toastHost && toastHost.isConnected && toastHost.ownerDocument === doc) {
        return;
    }
    unmountToastHost();

    const host = createMountHost(doc, TOAST_HOST_ID);
    host.style.position = "fixed";
    host.style.right = "0";
    host.style.bottom = "0";
    // A3-4: the toast host is layer 2147483647, above Steam's chrome and above the
    // floating news card (2147482000). The card host is appended later, so the two
    // layers must not be equal or DOM order would decide which one is on top.
    host.style.zIndex = String(LAYER.toast);
    host.style.pointerEvents = "none";
    try {
        doc.body.appendChild(host);
    } catch (error) {
        reportError("could not append the achievement toast host", error);
        return;
    }

    const root = createRoot(host);
    if (!root) {
        host.remove();
        reportMissingReactDom();
        return;
    }

    try {
        root.render(
            <LocalizedBoundary label="achievement toast">
                <UnlockToastHost />
            </LocalizedBoundary>,
        );
    } catch (error) {
        reportError("could not render the achievement toast host", error);
        try {
            root.unmount?.();
        } catch {
            // ignore
        }
        host.remove();
        return;
    }

    toastHost = host;
    toastRoot = root;
    info("achievement toast host mounted");
}

/**
 * Put the achievements block in Steam's right column, above Notes/Screenshots.
 * The host is inserted only after a stable anchor is found; otherwise the watcher
 * tries again on the next tick without disturbing the page.
 */
function mountSidePanel(doc: Document): void {
    if (disposed || (sideRoot && sideHost?.isConnected)) {
        return;
    }

    // A3-11: nothing mounted means nothing to unmount, and the call would
    // re-render the inline card on every watcher tick.
    if (sideRoot || sideHost) {
        unmountSidePanel();
    }
    const styles = getSteamAchievementStyles();
    const anchor = findRightColumnAnchor(doc, styles.section.RightColumnSection);
    if (!anchor || !anchor.parent.isConnected) {
        // The right column appears a few ticks after the route changes; only
        // warn once the placement watcher has really given up on it.
        sidePanelAnchorAttempts += 1;
        if (!sidePanelAnchorWarned && sidePanelAnchorAttempts >= 20) {
            sidePanelAnchorWarned = true;
            warn(
                "achievements side panel: right column not found; keeping inline strip; styles="
                + describeSteamStyles()
                + "; layout="
                + describeRightColumnLayout(doc, styles),
            );
        }
        return;
    }
    sidePanelAnchorAttempts = 0;

    const host = createMountHost(doc, SIDE_HOST_ID);
    try {
        anchor.parent.insertBefore(host, anchor.before);
    } catch {
        return;
    }

    const root = createRoot(host);
    if (!root) {
        host.remove();
        reportMissingReactDom();
        return;
    }

    try {
        root.render(
            <LocalizedBoundary label="achievements side panel">
                <AchievementsSidePanel />
            </LocalizedBoundary>,
        );
    } catch (error) {
        reportError("could not render the achievements side panel", error);
        try {
            root.unmount?.();
        } catch {
            // ignore
        }
        host.remove();
        return;
    }

    sideHost = host;
    sideRoot = root;
    try {
        const rect = host.getBoundingClientRect();
        info("achievements side panel mounted", JSON.stringify({
            x: Math.round(rect.x),
            y: Math.round(rect.y),
            w: Math.round(rect.width),
            h: Math.round(rect.height),
        }), "parent=" + (host.parentElement?.className ?? "").slice(0, 120));
    } catch {
        // logging must never break the mount
    }
    try {
        renderInlineCard();
    } catch (error) {
        reportError("could not update the inline card after mounting the side panel", error);
    }
    debugLog("achievements side panel mounted");
}

/** Re-render the inline card with the right fallback flag when the side panel changes. */
function renderInlineCard(): void {
    if (!inlineRoot) {
        return;
    }
    inlineRoot.render(
        <LocalizedBoundary label="inline news block">
            <AppPageNewsCard inline hideAchievements={Boolean(sideRoot)} />
        </LocalizedBoundary>,
    );
}

/**
 * Borrow Steam's placeholder box. The root is created and rendered before the box is
 * marked, so a failed mount leaves Steam's own box exactly as it was.
 */
function mountInline(doc: Document, container: HTMLElement): boolean {
    if (disposed) {
        return false;
    }

    const host = createMountHost(doc, INLINE_HOST_ID);
    try {
        container.appendChild(host);
    } catch (error) {
        reportError("could not append the news block to the placeholder", error);
        return false;
    }

    const root = createRoot(host);
    if (!root) {
        host.remove();
        reportMissingReactDom();
        return false;
    }

    inlineHost = host;
    inlineRoot = root;
    try {
        renderInlineCard();
    } catch (error) {
        reportError("could not render the news block, leaving the Steam box intact", error);
        try {
            root.unmount?.();
        } catch {
            // ignore
        }
        host.remove();
        inlineHost = null;
        inlineRoot = null;
        return false;
    }

    markPlaceholder(container);
    inlinePlaceholder = container;
    placeholderMisses = 0;
    unmountFloating();
    debugLog("news block placed inside the page");
    return true;
}

function mountFloating(doc: Document): void {
    if (disposed || floatingRoot) {
        return;
    }
    if (!doc.body) {
        warn("no document body to mount the floating card into");
        return;
    }

    const host = createMountHost(doc, FLOATING_HOST_ID);
    try {
        doc.body.appendChild(host);
    } catch (error) {
        reportError("could not append the floating news card", error);
        return;
    }

    const root = createRoot(host);
    if (!root) {
        host.remove();
        reportMissingReactDom();
        return;
    }

    try {
        root.render(
            <LocalizedBoundary label="floating news card">
                <AppPageNewsCard />
            </LocalizedBoundary>,
        );
    } catch (error) {
        reportError("could not render the floating news card", error);
        try {
            root.unmount?.();
        } catch {
            // ignore
        }
        host.remove();
        return;
    }

    floatingHost = host;
    floatingRoot = root;
    debugLog("floating card mounted");
}

/** Mount the home-page shelf above Steam's own shelves; never rebuild Steam's markup. */
function mountHomeShelf(doc: Document): void {
    if (disposed) {
        return;
    }
    if (shelfHost && shelfHost.isConnected && shelfHost.ownerDocument === doc) {
        return;
    }
    if (shelfHost || shelfRoot) {
        unmountHomeShelf();
    }

    const anchor = findHomeContent(doc);
    if (!anchor) {
        shelfMisses += 1;
        if (!shelfWarned && shelfMisses >= SHELF_MISSES_BEFORE_WARN) {
            shelfWarned = true;
            warn("home shelf: no scrollable home column found after", shelfMisses, "tries", describeHomeLayout(doc));
        }
        return;
    }
    shelfMisses = 0;

    const host = createMountHost(doc, SHELF_HOST_ID);
    try {
        // First child of the home column: above "recently played", below Steam's chrome.
        anchor.insertBefore(host, anchor.firstElementChild);
    } catch (error) {
        reportError("could not append the home shelf", error);
        return;
    }

    const root = createRoot(host);
    if (!root) {
        host.remove();
        reportMissingReactDom();
        return;
    }

    try {
        root.render(
            <LocalizedBoundary label="home shelf">
                <HomeShelf />
            </LocalizedBoundary>,
        );
    } catch (error) {
        reportError("could not render the home shelf", error);
        try {
            root.unmount?.();
        } catch {
            // ignore
        }
        host.remove();
        return;
    }

    shelfHost = host;
    shelfRoot = root;
    debugLog("home shelf mounted");
}

/** Places the news where a real game shows it, or falls back to the floating card. */
function updatePlacement(): void {
    if (disposed) {
        return;
    }

    const doc = libraryDocument ?? document;
    const appid = currentAppId();
    const shortcut = appid !== null && isShortcut(appid);

    // Steam can replace the body of a library window; keep one toast host alive.
    if (!toastHost || !toastHost.isConnected) {
        mountToastHost(doc);
    }

    // Steam can replace the right column without moving our route; recover the host.
    if (sideHost && !sideHost.isConnected) {
        unmountSidePanel();
    }
    if (shelfHost && !shelfHost.isConnected) {
        unmountHomeShelf();
    }

    if (inlineHost && inlineHost.isConnected && placementMadeFor === appid) {
        if (shortcut) {
            mountSidePanel(doc);
        } else {
            unmountSidePanel();
        }
        return;
    }

    // A new AppID deserves a fresh chance to find its placeholder before floating.
    const appChanged = placementMadeFor !== appid;
    unmountInline();
    if (appChanged) {
        placeholderMisses = 0;
    }
    placementMadeFor = appid;

    if (!shortcut) {
        placeholderMisses = 0;
        unmountFloating();
        unmountSidePanel();
        const path = currentPathname();
        if (appid === null && path !== lastLoggedPath) {
            lastLoggedPath = path;
            info("placement: no game page, route", path || "(empty)");
        }
        if (appid === null && isHomeRoute(path)) {
            mountHomeShelf(doc);
        } else {
            unmountHomeShelf();
        }
        return;
    }

    unmountHomeShelf();
    mountSidePanel(doc);

    const container = findPlaceholder(doc);
    if (container) {
        if (mountInline(doc, container)) {
            return;
        }
        // The Steam box is intact; the floating card is the safe fallback.
    } else {
        placeholderMisses += 1;
        if (placeholderMisses < MISSES_BEFORE_FLOATING) {
            return;
        }
        if (placeholderMisses === MISSES_BEFORE_FLOATING) {
            warn("no news placeholder after", placeholderMisses, "tries, falling back to the floating card");
        }
    }

    mountFloating(doc);
}

/** The only placement timer. Repeated window hooks restart it instead of adding another one. */
function startPlacementWatcher(): void {
    if (disposed) {
        return;
    }
    if (placementTimer !== null) {
        updatePlacement();
        return;
    }
    updatePlacement();
    placementTimer = setInterval(updatePlacement, PLACEMENT_INTERVAL_MS);
}

function stopPlacementWatcher(): void {
    if (placementTimer !== null) {
        clearInterval(placementTimer);
        placementTimer = null;
    }
}

/** A re-created library window gets fresh mounts; the previous document is restored first. */
function switchLibraryDocument(doc: Document): void {
    if (disposed) {
        return;
    }
    if (fallbackTimer !== null) {
        clearTimeout(fallbackTimer);
        fallbackTimer = null;
    }
    if (libraryDocument !== doc) {
        const previous = libraryDocument;
        stopPlacementWatcher();
        unmountInline();
        unmountFloating();
        unmountSidePanel();
        unmountHomeShelf();
        restorePlaceholders(previous);
        removeUiStyles(previous);
        libraryDocument = doc;
        placementMadeFor = null;
        placeholderMisses = 0;
        // A3-15: a new library document is a new placement episode, so the
        // "right column not found" warning must be able to fire again.
        sidePanelAnchorWarned = false;
        sidePanelAnchorAttempts = 0;
        debugLog("library document captured");
    }
    ensureUiStyles(doc);
    mountToastHost(doc);
    startPlacementWatcher();
}

function startLibraryFallback(): void {
    if (fallbackTimer !== null || disposed) {
        return;
    }
    fallbackTimer = setTimeout(() => {
        fallbackTimer = null;
        if (disposed || libraryDocument) {
            return;
        }
        libraryDocument = document;
        debugLog("window hook did not fire, using the main document");
        ensureUiStyles(document);
        mountToastHost(document);
        startPlacementWatcher();
    }, LIBRARY_FALLBACK_DELAY_MS);
}

/**
 * A webview reload does not call onDismount, so a window-level guard stops the timer
 * and gives Steam its box back before the document goes away.
 */
function installReloadGuard(): void {
    if (reloadGuardInstalled) {
        return;
    }
    reloadGuardInstalled = true;
    reloadGuardHandler = () => {
        disposed = true;
        teardown();
    };
    try {
        window.addEventListener("beforeunload", reloadGuardHandler);
        window.addEventListener("pagehide", reloadGuardHandler);
    } catch (error) {
        reportError("could not install the reload guard", error);
    }
}

function removeReloadGuard(): void {
    if (!reloadGuardInstalled) {
        return;
    }
    reloadGuardInstalled = false;
    const handler = reloadGuardHandler;
    reloadGuardHandler = null;
    if (!handler) {
        return;
    }
    try {
        window.removeEventListener("beforeunload", handler);
        window.removeEventListener("pagehide", handler);
    } catch {
        // the window is already going away
    }
}

/** Clears the timer, the fallback timer, every root and every placeholder mark. */
function teardown(): void {
    stopPlacementWatcher();
    if (fallbackTimer !== null) {
        clearTimeout(fallbackTimer);
        fallbackTimer = null;
    }
    unmountInline();
    unmountFloating();
    unmountSidePanel();
    unmountHomeShelf();
    unmountToastHost();
    removeUiStyles(libraryDocument ?? document);
    restorePlaceholders(libraryDocument ?? document);
    placementMadeFor = null;
    placeholderMisses = 0;
    // A3-15: a fresh mount is a fresh placement episode.
    sidePanelAnchorWarned = false;
    sidePanelAnchorAttempts = 0;
}

async function log(message: string): Promise<void> {
    try {
        await log_frontend({ msg: message });
    } catch {
        // backend logging is best effort
    }
}

const SettingsPanel = () => {
    const ui = useUiStrings();

    useEffect(() => {
        void log("settings panel mounted");
    }, []);

    // Millennium already prints the plugin name above this content; a second
    // title only stole vertical space from the narrow panel.
    return (
        <div style={{ padding: SPACE.md, color: TEXT }}>
            <p style={{ marginTop: 0 }}>{ui.settingsIntro}</p>
            <SettingsContent />
        </div>
    );
};

export default definePlugin(() => {
    disposed = false;
    installReloadGuard();
    ensureUiStyles(document);

    void log("plugin registered");
    debugLog("plugin registered");

    // #29: one check now and every 30 minutes; the toast host picks the events up.
    startVersionWatch();

    if (!routerHook) {
        // strict mode: the client types the hook as optional; without it the
        // page cannot be reached, so say so instead of throwing inside the try.
        void log("route registration skipped: routerHook is unavailable");
    } else {
        try {
            routerHook.addRoute(ROUTE, ShortcutNewsPage);
            debugLog("route registered", ROUTE);
        } catch (error) {
            reportError("could not register the route", error);
        }
    }

    try {
        // The client types this as optional; without it the page still works,
        // it just never mounts inside the game page.
        Millennium?.AddWindowCreateHook?.((info: WindowInfo) => {
            if (disposed) {
                return;
            }
            const name = info?.m_strName ?? "";
            if (!name.startsWith("SP Desktop")) {
                return;
            }
            const doc = info.m_popup?.document;
            if (!doc) {
                return;
            }
            debugLog("library window:", name);
            switchLibraryDocument(doc);
        });
    } catch (error) {
        reportError("could not hook window creation", error);
    }

    // If the window hook never fires, the main document is still worth trying.
    startLibraryFallback();

    const plugin: PanelPlugin = {
        title: "Shortcut News",
        icon: <IconsModule.Settings />,
        content: (
            <LocalizedBoundary label="settings panel">
                <SettingsPanel />
            </LocalizedBoundary>
        ),
        onDismount() {
            disposed = true;
            stopVersionWatch();
            removeReloadGuard();
            try {
                routerHook?.removeRoute(ROUTE);
            } catch {
                // route was never registered
            }
            teardown();
            removeUiStyles(document);
            libraryDocument = null;
            void log("plugin dismounted");
        },
    };

    return plugin;
});
