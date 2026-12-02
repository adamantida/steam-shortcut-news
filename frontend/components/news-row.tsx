import { Focusable } from "@steambrew/client";
import type { CSSProperties } from "react";
import { useRef } from "react";
import { openExternal } from "../core/navigation";
import { firstImage, stripHtml, type NewsItem } from "../core/steam";
import { ACCENT, BORDER_SOFT, HEADING, MUTED, RADIUS_ICON, SPACE, SURFACE_DEEP, TEXT, TYPE } from "../core/theme";
import { useUiStrings } from "../core/use-language";

export type NewsRowKind = "news" | "update";

/** Two lines of preview text, cut with the standard -webkit-box clamp. */
const previewStyle: CSSProperties = {
    color: TEXT,
    fontSize: TYPE.body,
    lineHeight: 1.5,
    display: "-webkit-box",
    WebkitLineClamp: 2,
    WebkitBoxOrient: "vertical",
    overflow: "hidden",
};

/** Steam's store news feed marks an update with a wrench, not a picture. */
function WrenchGlyph(): JSX.Element {
    return (
        <svg width="34" height="34" viewBox="0 0 24 24" aria-hidden="true" style={{ flexShrink: 0, opacity: 0.85 }}>
            <path
                fill="currentColor"
                d="M22.7 19l-9.1-9.1c.9-2.3.4-5-1.5-6.9-2-2-5-2.4-7.4-1.3L9 6 6 9 1.6 4.7C.4 7.1.9 10.1 2.9 12.1c1.9 1.9 4.6 2.4 6.9 1.5l9.1 9.1c.4.4 1 .4 1.4 0l2.3-2.3c.5-.4.5-1 .1-1.4z"
            />
        </svg>
    );
}

/**
 * One entry in the Steam-store news style (#101): a per-post picture when the
 * post has one, a NEWS label, the title, a two-line preview and the feed/date.
 * Update rows swap the picture for a wrench and add the build line.
 */
export function NewsRow(props: {
    item: NewsItem;
    kind?: NewsRowKind;
    big?: boolean;
    /** This row arrived after the last visit to the News tab (#94). */
    unread?: boolean;
}): JSX.Element {
    const { item, kind = "news", big = false, unread = false } = props;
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

    const isUpdate = kind === "update";
    // The post's own picture, never one shared header for the whole list.
    const image = isUpdate ? null : (item.image || firstImage(item.contents));
    const imageWidth = big ? 200 : 148;
    const imageHeight = big ? 112 : 84;
    const summary = stripHtml(item.contents);
    const build = isUpdate && item.gid.startsWith("build#") ? item.gid.slice(6) : "";
    // The store's update rows carry the version line, not the changelog body.
    const preview = isUpdate ? "" : summary.slice(0, big ? 220 : 160);
    // The publisher's version line wins over a bare build number.
    const version = isUpdate ? (item.version || (build ? ui.updateBuild(build) : "")) : "";
    // The source chip above the list already names SteamDB; the date is enough here.
    const meta = isUpdate
        ? (item.date ? ui.date(item.date) : "")
        : [item.feedlabel, item.date ? ui.date(item.date) : ""].filter(Boolean).join(" · ");

    return (
        <Focusable
            onActivate={open}
            onClick={open}
            className="scn-row"
            style={{
                display: "flex",
                alignItems: "center",
                gap: SPACE.md,
                padding: "12px 10px",
                borderBottom: BORDER_SOFT,
                cursor: "pointer",
                // Steam's placeholder centers text; a row is its own layout.
                textAlign: "left",
            }}
        >
            {isUpdate ? <WrenchGlyph /> : null}
            {image ? (
                <img
                    src={image}
                    alt=""
                    loading="lazy"
                    decoding="async"
                    onError={(event) => {
                        // A dead CDN path must not leave a broken-image glyph.
                        event.currentTarget.style.display = "none";
                    }}
                    style={{
                        width: imageWidth,
                        height: imageHeight,
                        objectFit: "cover",
                        borderRadius: RADIUS_ICON,
                        border: BORDER_SOFT,
                        flexShrink: 0,
                        background: SURFACE_DEEP,
                    }}
                />
            ) : null}
            <div style={{ minWidth: 0, flex: 1, display: "flex", flexDirection: "column", gap: 2 }}>
                <div
                    style={{
                        color: isUpdate ? MUTED : ACCENT,
                        fontSize: 10,
                        fontWeight: 700,
                        letterSpacing: 0.6,
                        textTransform: "uppercase",
                    }}
                >
                    {isUpdate ? ui.updateLabel : ui.newsLabel}
                </div>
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
                {version ? <div style={{ color: MUTED, fontSize: TYPE.meta }}>{version}</div> : null}
                <div style={previewStyle}>{preview}</div>
                {meta ? <div style={{ color: MUTED, fontSize: TYPE.meta, lineHeight: 1.35 }}>{meta}</div> : null}
            </div>
        </Focusable>
    );
}
