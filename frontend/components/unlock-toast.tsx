import { Focusable } from "@steambrew/client";
import type { KeyboardEvent } from "react";
import { useEffect, useState } from "react";
import { openAchievementsPage } from "../core/navigation";
import { subscribeToUnlocks, type UnlockEvent } from "../core/unlocks";
import { useAchievementPanelStrings, useUiStrings } from "../core/use-language";

type ToastItem = {
    id: number;
    event: UnlockEvent;
};

let nextToastId = 1;

/** Steam keeps a toast on screen for about five seconds. */
const TOAST_VISIBLE_MS = 5000;
const TOAST_EXIT_MS = 5500;

function isActivationKey(event: KeyboardEvent): boolean {
    return event.key === "Enter" || event.key === " " || event.key === "Spacebar";
}

/**
 * The toast itself: Steam's desktop popup shape (dark gradient, 48px icon,
 * uppercase caption) with the unlocked achievement and the store it came from.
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
                display: "flex",
                alignItems: "center",
                gap: 12,
                padding: 12,
                borderRadius: 2,
                border: "1px solid rgba(255,255,255,0.07)",
                background: "radial-gradient(155.42% 100% at 0% 0%, #23262e 0%, #0e141b 100%)",
                boxShadow: "0 8px 24px rgba(0,0,0,0.55)",
                cursor: onClick ? "pointer" : "default",
                color: "#fff",
                fontFamily: '"Motiva Sans", Arial, Helvetica, sans-serif',
            }}
        >
            {source ? (
                <img
                    src={source}
                    alt=""
                    width={48}
                    height={48}
                    style={{ width: 48, height: 48, flexShrink: 0, borderRadius: 2, objectFit: "cover" }}
                />
            ) : (
                <div
                    style={{
                        width: 48,
                        height: 48,
                        flexShrink: 0,
                        borderRadius: 2,
                        background: "linear-gradient(to right, #3b414a 0%, #2c3138 95%)",
                    }}
                />
            )}
            <div style={{ minWidth: 0 }}>
                <div
                    style={{
                        fontSize: 10,
                        letterSpacing: "1px",
                        textTransform: "uppercase",
                        color: "#8f98a0",
                        marginBottom: 3,
                    }}
                >
                    {strings.toastUnlocked}
                </div>
                <div
                    style={{
                        fontSize: 14,
                        lineHeight: "18px",
                        whiteSpace: "nowrap",
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                    }}
                >
                    {event.achievement.displayName}
                </div>
                <div
                    style={{
                        fontSize: 11,
                        color: "#8f98a0",
                        marginTop: 3,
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
 * bursts instead of stacking them, and slides in from the right edge.
 */
export function UnlockToastHost(): JSX.Element | null {
    const [items, setItems] = useState<ToastItem[]>([]);
    const [current, setCurrent] = useState<ToastItem | null>(null);
    const [visible, setVisible] = useState(false);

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
        setVisible(false);
        const showTimer = setTimeout(() => setVisible(true), 30);
        const hideTimer = setTimeout(() => setVisible(false), TOAST_VISIBLE_MS);
        const clearTimer = setTimeout(() => setCurrent(null), TOAST_EXIT_MS);
        return (): void => {
            clearTimeout(showTimer);
            clearTimeout(hideTimer);
            clearTimeout(clearTimer);
        };
    }, [current]);

    if (!current) {
        return null;
    }

    const { event } = current;

    const dismiss = (): void => {
        setVisible(false);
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
                width: 340,
                maxWidth: "calc(100vw - 32px)",
                zIndex: 2147483000,
                pointerEvents: "auto",
                transform: visible ? "translateX(0)" : "translateX(120%)",
                opacity: visible ? 1 : 0,
                transition: "transform 220ms ease, opacity 220ms ease",
            }}
        >
            <AchievementToastCard event={event} onClick={open} />
        </div>
    );
}
