import { Focusable } from "@steambrew/client";
import type { CSSProperties } from "react";
import { useRef } from "react";
import { openExternal } from "../core/navigation";
import { firstImage, stripHtml, type NewsItem } from "../core/steam";
import { ACCENT, BORDER_SOFT, HEADING, MUTED, RADIUS_ICON, SPACE, SURFACE_DEEP, TEXT, TYPE } from "../core/theme";
import { useUiStrings } from "../core/use-language";

/** Two lines of preview text, cut with the standard -webkit-box clamp. */
const bodyStyle: CSSProperties = {
    color: TEXT,
    fontSize: TYPE.body,
    lineHeight: 1.5,
    display: "-webkit-box",
    WebkitLineClamp: 2,
    WebkitBoxOrient: "vertical",
    overflow: "hidden",
};

/** One news entry. Focusable so a controller can open it, guarded against double activation. */
export function NewsRow(props: {
    item: NewsItem;
    big?: boolean;
    fallbackImage?: string;
    /** This row arrived after the last visit to the News tab (#94). */
    unread?: boolean;
}): JSX.Element {
    const { item, big = false, fallbackImage = "", unread = false } = props;
    const ui = useUiStrings();
    const lastOpen = useRef(0);

    const open = (): void => {
        const now = Date.now();
        if (now - lastOpen.current < 400) {
            return;
        }
        lastOpen.current = now;
        openExternal(item.url);
    };

    // Most feeds only carry an image for some posts; the game's own header art
    // keeps the list from turning into a wall of text.
    const image = firstImage(item.contents) || fallbackImage;
    const thumbWidth = big ? 168 : 96;
    const thumbHeight = big ? 94 : 54;
    const body = stripHtml(item.contents).slice(0, big ? 220 : 160);

    return (
        <Focusable
            onActivate={open}
            onClick={open}
            className="scn-row"
            style={{
                display: "flex",
                gap: SPACE.md,
                padding: "10px 10px",
                borderBottom: BORDER_SOFT,
                cursor: "pointer",
                // Steam's placeholder centers text; a row is its own layout.
                textAlign: "left",
            }}
        >
            {image ? (
                <img
                    src={image}
                    alt=""
                    className="scn-thumb"
                    onError={(event) => {
                        // A wrong or missing AppID must not leave a broken-image glyph.
                        event.currentTarget.style.display = "none";
                    }}
                    style={{
                        width: thumbWidth,
                        height: thumbHeight,
                        objectFit: "cover",
                        borderRadius: RADIUS_ICON,
                        border: BORDER_SOFT,
                        flexShrink: 0,
                        background: SURFACE_DEEP,
                    }}
                />
            ) : null}
            <div style={{ minWidth: 0, display: "flex", flexDirection: "column", gap: SPACE.xs }}>
                <div
                    style={{
                        display: "flex",
                        alignItems: "center",
                        gap: SPACE.xs,
                        color: HEADING,
                        fontSize: TYPE.title,
                        fontWeight: 600,
                        lineHeight: 1.3,
                    }}
                >
                    {unread ? (
                        <span
                            title={ui.newsUnread}
                            aria-label={ui.newsUnread}
                            style={{ width: 6, height: 6, borderRadius: "50%", background: ACCENT, flexShrink: 0 }}
                        />
                    ) : null}
                    <span style={{ minWidth: 0 }}>{item.title}</span>
                </div>
                <div style={{ color: MUTED, fontSize: TYPE.meta, lineHeight: 1.35 }}>
                    {item.feedlabel}
                    {item.date ? " · " + ui.date(item.date) : ""}
                </div>
                <div style={bodyStyle}>{body}</div>
            </div>
        </Focusable>
    );
}
