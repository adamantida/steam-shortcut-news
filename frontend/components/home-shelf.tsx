import { Focusable } from "@steambrew/client";
import type { KeyboardEvent } from "react";
import { useEffect, useMemo, useRef, useState } from "react";
import { fetchStoreNews } from "../core/api";
import { pickShelfItems, type ShelfEntry } from "../core/home";
import { getShortcuts, type ShortcutInfo } from "../core/library";
import { openExternal, openNewsPage } from "../core/navigation";
import { firstImage, steamHeaderImage } from "../core/steam";
import {
    ACCENT,
    BORDER_SOFT,
    FONT_FAMILY,
    HEADING,
    MUTED,
    RADIUS_ICON,
    SPACE,
    SURFACE,
    TYPE,
    isActivationKey,
} from "../core/theme";
import { useUiStrings } from "../core/use-language";
import { useConfig, useMapping } from "../core/use-store";

/** The shelf is a glance, not a feed: a few games, one post each. */
const SHORTCUT_LIMIT = 6;
const CARD_LIMIT = 5;
const LIBRARY_RETRY_ATTEMPTS = 10;
const LIBRARY_RETRY_INTERVAL_MS = 1000;

type ShelfTarget = { shortcut: ShortcutInfo; steamAppId: number };

/** One shelf card: the game's art, the game, the newest headline and its date. */
function ShelfCard(props: { entry: ShelfEntry; image: string; onOpen: () => void }): JSX.Element {
    const ui = useUiStrings();
    const lastOpen = useRef(0);
    const open = (): void => {
        const now = Date.now();
        if (now - lastOpen.current < 400) {
            return;
        }
        lastOpen.current = now;
        props.onOpen();
    };

    return (
        <Focusable
            role="button"
            aria-label={props.entry.item.title}
            onActivate={open}
            onClick={open}
            onKeyDown={(event: KeyboardEvent<HTMLDivElement>) => {
                if (isActivationKey(event)) {
                    event.preventDefault();
                    open();
                }
            }}
            className="scn-row"
            style={{
                width: 220,
                flexShrink: 0,
                display: "flex",
                flexDirection: "column",
                gap: SPACE.xs,
                padding: SPACE.sm,
                borderRadius: RADIUS_ICON,
                border: BORDER_SOFT,
                background: SURFACE,
                cursor: "pointer",
            }}
        >
            {props.image ? (
                <img
                    src={props.image}
                    alt=""
                    loading="lazy"
                    decoding="async"
                    onError={(event) => {
                        event.currentTarget.style.display = "none";
                    }}
                    style={{
                        width: "100%",
                        height: 94,
                        objectFit: "cover",
                        borderRadius: RADIUS_ICON,
                        border: BORDER_SOFT,
                    }}
                />
            ) : null}
            <div style={{ color: MUTED, fontSize: TYPE.meta }}>{props.entry.name}</div>
            <div
                style={{
                    color: HEADING,
                    fontSize: TYPE.body,
                    fontWeight: 600,
                    lineHeight: 1.35,
                    display: "-webkit-box",
                    WebkitLineClamp: 2,
                    WebkitBoxOrient: "vertical",
                    overflow: "hidden",
                }}
            >
                {props.entry.item.title}
            </div>
            {props.entry.item.date ? (
                <div style={{ color: MUTED, fontSize: TYPE.meta }}>{ui.date(props.entry.item.date)}</div>
            ) : null}
        </Focusable>
    );
}

/**
 * The library home page's news shelf (#95): the newest post of every mapped
 * shortcut, newest first. Hidden while it has nothing to show and when no
 * shortcut has news, so the home page is never given an empty box.
 */
export function HomeShelf(): JSX.Element | null {
    const ui = useUiStrings();
    const config = useConfig();
    const mappingTable = useMapping();
    const [shortcuts, setShortcuts] = useState<ShortcutInfo[] | null>(() => getShortcuts());
    const [items, setItems] = useState<ShelfEntry[]>([]);
    const token = useRef(0);

    // The collection store may still be filling when the home page mounts.
    useEffect(() => {
        if (shortcuts !== null && shortcuts.length > 0) {
            return (): void => undefined;
        }
        let attempts = 0;
        const timer = setInterval(() => {
            attempts += 1;
            const list = getShortcuts();
            if (list !== null && list.length > 0) {
                setShortcuts(list);
                clearInterval(timer);
                return;
            }
            if (attempts >= LIBRARY_RETRY_ATTEMPTS) {
                clearInterval(timer);
            }
        }, LIBRARY_RETRY_INTERVAL_MS);
        return (): void => clearInterval(timer);
    }, [shortcuts]);

    // One request per mapped shortcut, capped; the backend caches the feed for
    // ten minutes, so a revisit is cheap. The signature keeps the effect from
    // re-running on every mapping-table identity change.
    const targets = useMemo((): ShelfTarget[] => {
        if (shortcuts === null) {
            return [];
        }
        const result: ShelfTarget[] = [];
        for (const shortcut of shortcuts) {
            const mapping = mappingTable[String(shortcut.appid)];
            if (!mapping) {
                continue;
            }
            result.push({ shortcut, steamAppId: mapping.steamAppId });
            if (result.length >= SHORTCUT_LIMIT) {
                break;
            }
        }
        return result;
    }, [shortcuts, mappingTable]);
    const signature = targets.map((target) => target.shortcut.appid + ":" + target.steamAppId).join(",");

    useEffect(() => {
        token.current += 1;
        const run = token.current;
        setItems([]);
        if (targets.length === 0) {
            return (): void => {
                token.current += 1;
            };
        }

        void (async () => {
            const results = await Promise.all(
                targets.map(async (target): Promise<ShelfEntry | null> => {
                    const result = await fetchStoreNews(target.steamAppId, config.language, 1);
                    if (result.error || result.data.length === 0) {
                        return null;
                    }
                    return { appid: target.shortcut.appid, name: target.shortcut.name, item: result.data[0] };
                }),
            );
            if (run !== token.current) {
                return;
            }
            setItems(
                pickShelfItems(
                    results.filter((entry): entry is ShelfEntry => entry !== null),
                    CARD_LIMIT,
                ),
            );
        })();

        return (): void => {
            token.current += 1;
        };
    }, [signature, config.language]);

    if (items.length === 0) {
        return null;
    }

    const openPage = (): void => openNewsPage();
    const openCard = (entry: ShelfEntry): void => {
        if (entry.item.url) {
            openExternal(entry.item.url);
        } else {
            openNewsPage(entry.appid);
        }
    };

    return (
        <div
            className="scn-card"
            style={{ padding: SPACE.md, marginBottom: SPACE.md, fontFamily: FONT_FAMILY }}
        >
            <div
                style={{
                    display: "flex",
                    alignItems: "center",
                    gap: SPACE.sm,
                    flexWrap: "wrap",
                    marginBottom: SPACE.sm,
                }}
            >
                <div style={{ flex: 1, minWidth: 120, color: HEADING, fontSize: TYPE.section, fontWeight: 600 }}>
                    {ui.shelfTitle}
                </div>
                <Focusable
                    role="link"
                    onClick={openPage}
                    onKeyDown={(event: KeyboardEvent<HTMLDivElement>) => {
                        if (isActivationKey(event)) {
                            event.preventDefault();
                            openPage();
                        }
                    }}
                    style={{ color: ACCENT, fontSize: TYPE.body, cursor: "pointer", whiteSpace: "nowrap" }}
                >
                    {ui.shelfOpenPage}
                </Focusable>
            </div>
            <div className="scn-shelf">
                {items.map((entry) => {
                    const mapping = mappingTable[String(entry.appid)];
                    const image = entry.item.image
                        || firstImage(entry.item.contents)
                        || steamHeaderImage(mapping?.steamAppId ?? null);
                    return (
                        <ShelfCard
                            key={entry.appid}
                            entry={entry}
                            image={image}
                            onOpen={() => openCard(entry)}
                        />
                    );
                })}
            </div>
        </div>
    );
}
