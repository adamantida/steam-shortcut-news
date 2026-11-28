import { DialogButton } from "@steambrew/client";
import React, { useState } from "react";
import { isUpdatePost, stripHtml, type NewsItem } from "../core/steam";

const cardStyle: React.CSSProperties = {
    background: "rgba(0,0,0,0.2)",
    border: "1px solid rgba(255,255,255,0.1)",
    borderRadius: "8px",
    padding: "12px",
    display: "flex",
    flexDirection: "column",
    gap: "6px",
};

function openExternal(url: string): void {
    try {
        const client = (window as unknown as { SteamClient?: any }).SteamClient;
        if (client?.System?.OpenInSystemBrowser) {
            client.System.OpenInSystemBrowser(url);
            return;
        }
    } catch {
        // fall back to a browser tab
    }
    window.open(url, "_blank");
}

function formatDate(unixSeconds: number): string {
    try {
        return new Date(unixSeconds * 1000).toLocaleDateString();
    } catch {
        return "";
    }
}

function NewsCard({ item }: { item: NewsItem }): JSX.Element {
    const [expanded, setExpanded] = useState(false);
    const body = stripHtml(item.contents);
    const truncated = body.length > 280 && !expanded;
    const preview = truncated ? `${body.slice(0, 280)}...` : body;

    return (
        <div style={cardStyle}>
            <div style={{ display: "flex", justifyContent: "space-between", gap: "12px" }}>
                <div style={{ color: "#ffffff", fontWeight: 600, lineHeight: 1.3 }}>{item.title}</div>
                <div style={{ color: "#8f98a0", fontSize: "12px", whiteSpace: "nowrap" }}>{formatDate(item.date)}</div>
            </div>
            <div style={{ color: "#8f98a0", fontSize: "12px" }}>{item.feedlabel}</div>
            {preview.length > 0 && <div style={{ color: "#b8b6b4", lineHeight: 1.45 }}>{preview}</div>}
            <div style={{ display: "flex", gap: "8px", marginTop: "4px" }}>
                {body.length > 280 && (
                    <DialogButton onClick={() => setExpanded((value) => !value)}>
                        {expanded ? "Less" : "More"}
                    </DialogButton>
                )}
                <DialogButton onClick={() => openExternal(item.url)}>Open</DialogButton>
            </div>
        </div>
    );
}

export function NewsList(props: { items: NewsItem[]; emptyText: string }): JSX.Element {
    if (props.items.length === 0) {
        return <div style={{ color: "#8f98a0", padding: "12px 0" }}>{props.emptyText}</div>;
    }

    return (
        <div style={{ display: "flex", flexDirection: "column", gap: "8px", paddingBottom: "12px" }}>
            {props.items.map((item) => (
                <NewsCard key={item.gid} item={item} />
            ))}
        </div>
    );
}

export function UpdatesList(props: { items: NewsItem[] }): JSX.Element {
    const updates = props.items.filter(isUpdatePost);

    return (
        <NewsList
            items={updates}
            emptyText="No update announcements in the recent news feed. The News tab may still have something."
        />
    );
}
