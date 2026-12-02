import { Focusable } from "@steambrew/client";
import type { CSSProperties, KeyboardEvent, ReactNode } from "react";
import { useEffect, useRef, useState } from "react";
import { fetchStoreMedia } from "../core/api";
import { openExternal } from "../core/navigation";
import { storePageUrl, type StoreMedia, type StoreScreenshot, type StoreTrailer } from "../core/steam";
import {
    ACCENT,
    BORDER_SOFT,
    HEADING,
    MUTED,
    RADIUS_ICON,
    SPACE,
    TYPE,
    isActivationKey,
} from "../core/theme";
import { useUiStrings } from "../core/use-language";

const SCREENSHOT_LIMIT = 8;
const TRAILER_LIMIT = 3;
const TILE_WIDTH = 168;
const TILE_HEIGHT = 94;

type MediaState =
    | { status: "loading" }
    | { status: "ready"; media: StoreMedia }
    | { status: "empty" }
    | { status: "error" };

/** One clickable picture; the guard stops a controller gesture from opening it twice. */
function MediaTile(props: {
    label: string;
    onOpen: () => void;
    children: ReactNode;
    style?: CSSProperties;
}): JSX.Element {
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
            aria-label={props.label}
            onActivate={open}
            onClick={open}
            onKeyDown={(event: KeyboardEvent<HTMLDivElement>) => {
                if (isActivationKey(event)) {
                    event.preventDefault();
                    open();
                }
            }}
            className="scn-media-tile"
            style={props.style}
        >
            {props.children}
        </Focusable>
    );
}

function hideBrokenImage(event: { currentTarget: HTMLImageElement }): void {
    // A stale CDN path must not leave a broken-image glyph in the row.
    event.currentTarget.style.display = "none";
}

/**
 * Store screenshots and trailers under the news block (#93).
 * The media comes from the same appdetails endpoint with filters=screenshots,movies,
 * so it works without an API key. Steam no longer returns a direct video file for a
 * trailer, so a trailer opens the store page, which owns the player.
 */
export function StoreMedia(props: {
    steamAppId: number;
    language: string;
    /** The page's Refresh button bumps this, so the block reloads with the news. */
    refreshToken?: number;
}): JSX.Element | null {
    const ui = useUiStrings();
    const [state, setState] = useState<MediaState>({ status: "loading" });
    const token = useRef(0);

    useEffect(() => {
        token.current += 1;
        const run = token.current;
        setState({ status: "loading" });

        void (async () => {
            const result = await fetchStoreMedia(props.steamAppId, props.language);
            if (run !== token.current) {
                return;
            }
            if (result.error) {
                setState({ status: "error" });
                return;
            }
            const media = result.data;
            if (!media || (media.screenshots.length === 0 && media.trailers.length === 0)) {
                setState({ status: "empty" });
                return;
            }
            setState({ status: "ready", media });
        })();

        return (): void => {
            token.current += 1;
        };
    }, [props.steamAppId, props.language, props.refreshToken]);

    const storeUrl = storePageUrl(props.steamAppId);
    const openStore = (): void => {
        if (storeUrl) {
            openExternal(storeUrl);
        }
    };

    let body: JSX.Element;
    if (state.status === "loading") {
        body = (
            <div className="scn-media-row" aria-hidden="true">
                {[0, 1, 2].map((tile) => (
                    <div
                        key={tile}
                        className="scn-skeleton"
                        style={{
                            width: TILE_WIDTH,
                            height: TILE_HEIGHT,
                            flexShrink: 0,
                            borderRadius: RADIUS_ICON,
                        }}
                    />
                ))}
            </div>
        );
    } else if (state.status === "empty") {
        body = <div style={{ color: MUTED, fontSize: TYPE.meta, lineHeight: 1.45 }}>{ui.mediaEmpty}</div>;
    } else if (state.status === "error") {
        body = <div style={{ color: MUTED, fontSize: TYPE.meta, lineHeight: 1.45 }}>{ui.mediaFailed}</div>;
    } else {
        const screenshots: StoreScreenshot[] = state.media.screenshots.slice(0, SCREENSHOT_LIMIT);
        const trailers: StoreTrailer[] = state.media.trailers.slice(0, TRAILER_LIMIT);
        const openScreenshot = (shot: StoreScreenshot): void => {
            const url = shot.full || shot.thumbnail;
            if (url) {
                openExternal(url);
            }
        };
        const openTrailer = (): void => {
            // The store page has the player; appdetails only carries a thumbnail.
            openExternal(storeUrl ? "steam://store/" + String(props.steamAppId) : "");
        };

        body = (
            <div className="scn-media-row">
                {screenshots.map((shot) => (
                    <MediaTile
                        key={"s" + String(shot.id) + shot.thumbnail}
                        label={ui.mediaScreenshot}
                        onOpen={() => openScreenshot(shot)}
                        style={{ width: TILE_WIDTH, height: TILE_HEIGHT }}
                    >
                        <img
                            src={shot.thumbnail || shot.full}
                            alt=""
                            loading="lazy"
                            decoding="async"
                            onError={hideBrokenImage}
                        />
                    </MediaTile>
                ))}
                {trailers.map((trailer) => (
                    <MediaTile
                        key={"t" + String(trailer.id) + trailer.thumbnail}
                        label={ui.mediaTrailer(trailer.name)}
                        onOpen={openTrailer}
                        style={{ width: TILE_WIDTH, height: TILE_HEIGHT }}
                    >
                        <img
                            src={trailer.thumbnail}
                            alt=""
                            loading="lazy"
                            decoding="async"
                            onError={hideBrokenImage}
                        />
                        <span className="scn-media-play" />
                    </MediaTile>
                ))}
            </div>
        );
    }

    return (
        <div style={{ marginTop: SPACE.md, paddingTop: SPACE.md, borderTop: BORDER_SOFT }}>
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
                    {ui.mediaTitle}
                </div>
                {storeUrl ? (
                    <Focusable
                        role="link"
                        onClick={openStore}
                        onKeyDown={(event: KeyboardEvent<HTMLDivElement>) => {
                            if (isActivationKey(event)) {
                                event.preventDefault();
                                openStore();
                            }
                        }}
                        style={{ color: ACCENT, fontSize: TYPE.body, cursor: "pointer", whiteSpace: "nowrap" }}
                    >
                        {ui.mediaOpenStore}
                    </Focusable>
                ) : null}
            </div>
            {body}
        </div>
    );
}
