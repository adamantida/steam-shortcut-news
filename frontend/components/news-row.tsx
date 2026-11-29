import { Focusable } from "@steambrew/client";
import { useRef } from "react";
import { openExternal } from "../core/navigation";
import { firstImage, stripHtml, type NewsItem } from "../core/steam";
import { DIVIDER, HEADING, MUTED, TEXT } from "../core/theme";
import { useUiStrings } from "../core/use-language";

/** One news entry. Focusable so a controller can open it, guarded against double activation. */
export function NewsRow(props: { item: NewsItem; big?: boolean }): JSX.Element {
    const { item, big = false } = props;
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

    const image = big ? firstImage(item.contents) : null;
    const body = stripHtml(item.contents).slice(0, big ? 220 : 160);

    return (
        <Focusable
            onActivate={open}
            onClick={open}
            style={{
                display: "flex",
                gap: "14px",
                padding: "12px 0",
                borderTop: DIVIDER,
                cursor: "pointer",
            }}
        >
            {image ? (
                <img
                    src={image}
                    alt=""
                    style={{
                        width: "180px",
                        height: "101px",
                        objectFit: "cover",
                        borderRadius: "6px",
                        flexShrink: 0,
                        background: "#111",
                    }}
                />
            ) : null}
            <div style={{ minWidth: 0, display: "flex", flexDirection: "column", gap: "4px" }}>
                <div style={{ color: HEADING, fontSize: big ? "16px" : "14px", fontWeight: 600, lineHeight: 1.3 }}>
                    {item.title}
                </div>
                <div style={{ color: MUTED, fontSize: "12px" }}>
                    {item.feedlabel}
                    {item.date ? " · " + ui.date(item.date) : ""}
                </div>
                <div style={{ color: TEXT, fontSize: big ? "13px" : "12px", lineHeight: 1.45 }}>{body}</div>
            </div>
        </Focusable>
    );
}
