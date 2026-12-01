import { Focusable } from "@steambrew/client";
import type { KeyboardEvent } from "react";
import { useEffect, useState } from "react";
import { openAchievementsPage } from "../core/navigation";
import {
    BORDER,
    BORDER_GOLD,
    FONT_FAMILY,
    GOLD,
    HEADING,
    ICON_PLACEHOLDER,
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
} from "../core/theme";
import { playNotificationSound } from "../core/sound";
import { subscribeToUnlocks, type UnlockEvent } from "../core/unlocks";
import { useAchievementPanelStrings, useUiStrings } from "../core/use-language";
import { useConfig } from "../core/use-store";

type ToastItem = {
    id: number;
    event: UnlockEvent;
};

let nextToastId = 1;

/** Steam keeps a toast on screen for about five seconds. */
const TOAST_VISIBLE_MS = 5000;
const TOAST_EXIT_MS = 5500;

/** The Steam popup block: 360x96 with a 56px achievement icon. */
const TOAST_WIDTH = 360;
const TOAST_HEIGHT = 96;
const TOAST_ICON = 56;

function cn(...values: Array<string | false | null | undefined>): string {
    return values.filter(Boolean).join(" ");
}

function isActivationKey(event: KeyboardEvent): boolean {
    return event.key === "Enter" || event.key === " " || event.key === "Spacebar";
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
    const source = event.achievement.icon || event.achievement.icongray;
    const subtitle = event.source
        ? event.gameName + " · " + strings.local(ui.sourceLabel(event.source))
        : event.gameName;

    return (
        <Focusable
            role="button"
            aria-label={actionLabel ?? ui.openAchievements}
            onClick={onClick}
            onActivate={onClick}
            onKeyDown={(event_: KeyboardEvent<HTMLDivElement>) => {
                if (!onClick || !isActivationKey(event_)) {
                    return;
                }
                event_.preventDefault();
                onClick();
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
 * Steam-style achievement toast host. It listens to the unlock bus, queues
 * bursts instead of stacking them, and slides in from the right edge with the
 * shared .scn-toast animation.
 */
export function UnlockToastHost(): JSX.Element | null {
    const config = useConfig();
    const [items, setItems] = useState<ToastItem[]>([]);
    const [current, setCurrent] = useState<ToastItem | null>(null);
    // The exit class is only added for the last 500ms of a toast's life.
    const [exiting, setExiting] = useState(false);

    useEffect(() => subscribeToUnlocks((event) => {
        setItems((queue) => [...queue, { id: nextToastId++, event }]);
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
        // #28: the same sound the overlay plays, unless the player turned it off.
        if (config.toastSound) {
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
        return null;
    }

    const { event } = current;
    // "+N" counts the notifications waiting behind the one on screen.
    const queued = items.length;

    const dismiss = (): void => {
        setExiting(false);
        setCurrent(null);
    };

    const open = (): void => {
        dismiss();
        if (event.appid > 0) {
            openAchievementsPage(event.appid);
        }
    };

    return (
        <div
            role="status"
            aria-live="polite"
            style={{
                position: "fixed",
                right: 16,
                bottom: 16,
                width: TOAST_WIDTH,
                maxWidth: "calc(100vw - 32px)",
                zIndex: 2147483000,
                pointerEvents: "auto",
            }}
        >
            <div className={cn("scn-toast", exiting && "scn-toast--out")} style={{ position: "relative" }}>
                <AchievementToastCard event={event} onClick={open} />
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
            </div>
        </div>
    );
}
