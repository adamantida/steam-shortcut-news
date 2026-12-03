import { Focusable } from "@steambrew/client";
import type { CSSProperties, KeyboardEvent } from "react";
import { useEffect, useRef, useState } from "react";
import { openAchievementsPage, openUpdatesPage } from "../core/navigation";
import {
    BORDER,
    BORDER_GOLD,
    BORDER_SOFT,
    FONT_FAMILY,
    GOLD,
    HEADING,
    ICON_PLACEHOLDER,
    LAYER,
    MUTED,
    RADIUS_CHIP,
    RADIUS_ICON,
    RADIUS_TOAST,
    SHADOW,
    SHADOW_SOFT,
    SPACE,
    SURFACE_DEEP,
    SURFACE_RAISED,
    TYPE,
    createActivationGuard,
    isActivationKey,
} from "../core/theme";
import { playNotificationSound } from "../core/sound";
import { subscribeToUnlocks, subscribeToUpdates, shouldPlayClientSound, type UnlockEvent, type UpdateEvent } from "../core/unlocks";
import { useAchievementPanelStrings, useUiStrings } from "../core/use-language";
import { useConfig } from "../core/use-store";

/** The host queues two kinds: an achievement unlock and a new build. */
type ToastItem =
    | { id: number; kind: "unlock"; event: UnlockEvent }
    | { id: number; kind: "update"; event: UpdateEvent };

let nextToastId = 1;

/** Steam keeps a toast on screen for about five seconds. */
const TOAST_VISIBLE_MS = 5000;
const TOAST_EXIT_MS = 5500;

/** The Steam popup block: 360x96 with a 56px achievement icon. */
const TOAST_WIDTH = 360;
const TOAST_HEIGHT = 96;
const TOAST_ICON = 56;

/**
 * The fixed host of the toast card. A3-13: it is rendered even while nothing
 * is queued, because a live region has to be in the tree before its content
 * changes or a screen reader may not announce the toast at all.
 */
const toastRegionStyle: CSSProperties = {
    position: "fixed",
    right: 16,
    bottom: 16,
    width: TOAST_WIDTH,
    maxWidth: "calc(100vw - 32px)",
    // A3-4: layer 2147483647, above the floating news card (2147482000) and
    // above Steam's own chrome.
    zIndex: LAYER.toast,
    // Only the card takes clicks; the empty region must not cover the page.
    pointerEvents: "none",
};

/** Text a screen reader announces without painting it. */
const visuallyHidden: CSSProperties = {
    position: "absolute",
    width: 1,
    height: 1,
    margin: -1,
    padding: 0,
    overflow: "hidden",
    clip: "rect(0 0 0 0)",
    whiteSpace: "nowrap",
    border: 0,
};

function cn(...values: Array<string | false | null | undefined>): string {
    return values.filter(Boolean).join(" ");
}

/**
 * The toast itself: Steam's desktop popup shape (raised-to-deep gradient, gold
 * edge, 56px icon, uppercase caption) with the unlocked achievement and the
 * store it came from.
 * #24: a real button: Focusable, named, and activatable from the keyboard.
 */
export function AchievementToastCard(props: {
    event: UnlockEvent;
    onClick?: () => void;
    /** Accessible name for the click action; the preview dismisses instead of opening. */
    actionLabel?: string;
}): JSX.Element {
    const { event, onClick, actionLabel } = props;
    const strings = useAchievementPanelStrings();
    const ui = useUiStrings();
    // A3-6: one click can arrive as onClick and as onActivate; open it once.
    const guard = useRef(createActivationGuard());
    const activate = (): void => {
        if (onClick && guard.current()) {
            onClick();
        }
    };
    const source = event.achievement.icon || event.achievement.icongray;
    const subtitle = event.source
        ? event.gameName + " · " + strings.local(ui.sourceLabel(event.source))
        : event.gameName;

    return (
        <Focusable
            role="button"
            aria-label={actionLabel ?? ui.openAchievements}
            onClick={activate}
            onActivate={activate}
            onKeyDown={(event_: KeyboardEvent<HTMLDivElement>) => {
                if (!onClick || !isActivationKey(event_)) {
                    return;
                }
                event_.preventDefault();
                activate();
            }}
            style={{
                position: "relative",
                display: "flex",
                alignItems: "center",
                gap: SPACE.md,
                width: TOAST_WIDTH,
                maxWidth: "100%",
                height: TOAST_HEIGHT,
                boxSizing: "border-box",
                padding: "12px 14px 12px 16px",
                borderRadius: RADIUS_TOAST,
                border: BORDER,
                background: "linear-gradient(135deg, " + SURFACE_RAISED + " 0%, " + SURFACE_DEEP + " 100%)",
                boxShadow: SHADOW,
                overflow: "hidden",
                cursor: onClick ? "pointer" : "default",
                color: HEADING,
                fontFamily: FONT_FAMILY,
            }}
        >
            {/* The gold edge is Steam's "something was earned" marker. */}
            <div
                aria-hidden="true"
                style={{ position: "absolute", left: 0, top: 0, bottom: 0, width: 3, background: GOLD }}
            />
            <div
                style={{
                    flexShrink: 0,
                    width: TOAST_ICON,
                    height: TOAST_ICON,
                    borderRadius: RADIUS_ICON,
                    border: BORDER_GOLD,
                    boxShadow: "0 0 12px rgba(228,167,74,0.20)",
                    overflow: "hidden",
                    background: "rgba(0,0,0,0.30)",
                }}
            >
                {source ? (
                    <img
                        src={source}
                        alt=""
                        width={TOAST_ICON}
                        height={TOAST_ICON}
                        style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }}
                    />
                ) : (
                    <div
                        style={{
                            width: "100%",
                            height: "100%",
                            background: ICON_PLACEHOLDER,
                        }}
                    />
                )}
            </div>
            <div style={{ minWidth: 0, flex: 1 }}>
                <div
                    style={{
                        fontSize: TYPE.caption,
                        fontWeight: 700,
                        letterSpacing: "1.2px",
                        textTransform: "uppercase",
                        color: GOLD,
                        marginBottom: 2,
                        whiteSpace: "nowrap",
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                    }}
                >
                    {strings.toastUnlocked}
                </div>
                <div
                    style={{
                        fontSize: TYPE.title,
                        fontWeight: 600,
                        lineHeight: "19px",
                        color: HEADING,
                        whiteSpace: "nowrap",
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                    }}
                >
                    {event.achievement.displayName}
                </div>
                <div
                    style={{
                        fontSize: TYPE.meta,
                        lineHeight: "15px",
                        color: MUTED,
                        marginTop: 2,
                        whiteSpace: "nowrap",
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                    }}
                >
                    {subtitle}
                </div>
            </div>
        </Focusable>
    );
}

/**
 * The neutral update toast: same Steam popup shape, but no gold edge and no
 * achievement icon — an update is information, not something earned. The click
 * opens the Updates tab of the plugin page (an external browser would be a
 * different surface than the one the player is looking at).
 */
export function UpdateToastCard(props: {
    event: UpdateEvent;
    onClick?: () => void;
    /** Accessible name for the click action. */
    actionLabel?: string;
}): JSX.Element {
    const { event, onClick, actionLabel } = props;
    const ui = useUiStrings();
    // A3-6: one click can arrive as onClick and as onActivate; open it once.
    const guard = useRef(createActivationGuard());
    const activate = (): void => {
        if (onClick && guard.current()) {
            onClick();
        }
    };

    return (
        <Focusable
            role="button"
            aria-label={actionLabel ?? ui.updates}
            onClick={activate}
            onActivate={activate}
            onKeyDown={(event_: KeyboardEvent<HTMLDivElement>) => {
                if (!onClick || !isActivationKey(event_)) {
                    return;
                }
                event_.preventDefault();
                activate();
            }}
            style={{
                position: "relative",
                display: "flex",
                alignItems: "center",
                gap: SPACE.md,
                width: TOAST_WIDTH,
                maxWidth: "100%",
                height: TOAST_HEIGHT,
                boxSizing: "border-box",
                padding: "12px 14px 12px 16px",
                borderRadius: RADIUS_TOAST,
                border: BORDER,
                background: "linear-gradient(135deg, " + SURFACE_RAISED + " 0%, " + SURFACE_DEEP + " 100%)",
                boxShadow: SHADOW,
                overflow: "hidden",
                cursor: onClick ? "pointer" : "default",
                color: HEADING,
                fontFamily: FONT_FAMILY,
            }}
        >
            {/* No gold stripe: the achievement toast keeps the only gold in the client. */}
            <div
                aria-hidden="true"
                style={{
                    flexShrink: 0,
                    width: TOAST_ICON,
                    height: TOAST_ICON,
                    borderRadius: RADIUS_ICON,
                    border: BORDER_SOFT,
                    overflow: "hidden",
                    background: ICON_PLACEHOLDER,
                }}
            />
            <div style={{ minWidth: 0, flex: 1 }}>
                <div
                    style={{
                        fontSize: TYPE.caption,
                        fontWeight: 700,
                        letterSpacing: "1.2px",
                        textTransform: "uppercase",
                        color: MUTED,
                        marginBottom: 2,
                        whiteSpace: "nowrap",
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                    }}
                >
                    {ui.updates}
                </div>
                <div
                    style={{
                        fontSize: TYPE.title,
                        fontWeight: 600,
                        lineHeight: "19px",
                        color: HEADING,
                        whiteSpace: "nowrap",
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                    }}
                >
                    {ui.updateToastTitle(event.gameName)}
                </div>
                <div
                    style={{
                        fontSize: TYPE.meta,
                        lineHeight: "15px",
                        color: MUTED,
                        marginTop: 2,
                        whiteSpace: "nowrap",
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                    }}
                >
                    {ui.updateToastBuild(event.buildId)}
                </div>
            </div>
        </Focusable>
    );
}

/**
 * Steam-style toast host. It listens to the unlock and update buses, queues
 * bursts instead of stacking them, and slides in from the right edge with the
 * shared .scn-toast animation.
 */
export function UnlockToastHost(): JSX.Element | null {
    const config = useConfig();
    const ui = useUiStrings();
    const [items, setItems] = useState<ToastItem[]>([]);
    const [current, setCurrent] = useState<ToastItem | null>(null);
    // The exit class is only added for the last 500ms of a toast's life.
    const [exiting, setExiting] = useState(false);

    useEffect(() => subscribeToUnlocks((event) => {
        setItems((queue) => [...queue, { id: nextToastId++, kind: "unlock", event }]);
    }), []);

    useEffect(() => subscribeToUpdates((event) => {
        setItems((queue) => [...queue, { id: nextToastId++, kind: "update", event }]);
    }), []);

    // Show one toast at a time; the queue keeps a burst readable.
    useEffect(() => {
        if (current !== null || items.length === 0) {
            return;
        }
        const [first, ...rest] = items;
        setItems(rest);
        setCurrent(first);
    }, [current, items]);

    useEffect(() => {
        if (!current) {
            return (): void => undefined;
        }
        // #28: the same sound the overlay plays, unless the player turned it off
        // or the in-game overlay already played it for this unlock.
        const playSound = current.kind === "unlock"
            ? shouldPlayClientSound(current.event, config.toastSound)
            : config.toastSound;
        if (playSound) {
            void playNotificationSound();
        }
        setExiting(false);
        const hideTimer = setTimeout(() => setExiting(true), TOAST_VISIBLE_MS);
        // Reset the exit class before the next queued toast becomes current,
        // otherwise it would replay the out animation for one frame.
        const clearTimer = setTimeout(() => {
            setExiting(false);
            setCurrent(null);
        }, TOAST_EXIT_MS);
        return (): void => {
            clearTimeout(hideTimer);
            clearTimeout(clearTimer);
        };
    }, [current]);

    if (!current) {
        // A3-13: keep the empty live region mounted, so the first toast is a
        // content change in an existing region instead of a new region.
        return <div role="status" aria-live="polite" style={toastRegionStyle} />;
    }

    // "+N" counts the notifications waiting behind the one on screen.
    const queued = items.length;

    const dismiss = (): void => {
        setExiting(false);
        setCurrent(null);
    };

    const open = (): void => {
        const item = current;
        dismiss();
        if (item.event.appid <= 0) {
            return;
        }
        if (item.kind === "unlock") {
            openAchievementsPage(item.event.appid);
        } else {
            openUpdatesPage(item.event.appid);
        }
    };

    return (
        <div role="status" aria-live="polite" style={toastRegionStyle}>
            <div
                className={cn("scn-toast", exiting && "scn-toast--out")}
                style={{ position: "relative", pointerEvents: "auto" }}
            >
                {current.kind === "unlock" ? (
                    <AchievementToastCard event={current.event} onClick={open} />
                ) : (
                    <UpdateToastCard event={current.event} onClick={open} />
                )}
                {queued > 0 ? (
                    <span
                        aria-hidden="true"
                        className="scn-chip"
                        style={{
                            position: "absolute",
                            top: -8,
                            right: -8,
                            padding: "2px 7px",
                            borderRadius: RADIUS_CHIP,
                            border: BORDER_GOLD,
                            background: SURFACE_RAISED,
                            color: GOLD,
                            fontSize: TYPE.caption,
                            fontWeight: 700,
                            letterSpacing: "0.4px",
                            boxShadow: SHADOW_SOFT,
                        }}
                    >
                        +{queued}
                    </span>
                ) : null}
                {/* A3-13: the visible "+N" is a glyph; say the count in words. */}
                {queued > 0 ? <span style={visuallyHidden}>{ui.toastQueued(queued)}</span> : null}
            </div>
        </div>
    );
}
