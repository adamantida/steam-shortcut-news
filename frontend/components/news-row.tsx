import { firstImage, stripHtml, type NewsItem } from "../core/steam";
import { DIVIDER, HEADING, MUTED, TEXT } from "../core/theme";

export function formatDate(unixSeconds: number): string {
    try {
        return new Date(unixSeconds * 1000).toLocaleDateString();
    } catch {
        return "";
    }
}

/** Steam keeps news links inside the client, so the system browser is the sane target. */
export function openExternal(url: string): void {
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

export function NewsRow({ item, big }: { item: NewsItem; big: boolean }): JSX.Element {
    const image = big ? firstImage(item.contents) : null;
    const body = stripHtml(item.contents).slice(0, big ? 220 : 160);

    return (
        <div
            onClick={() => openExternal(item.url)}
            style={{
                display: "flex",
                gap: "14px",
                padding: "12px 0",
                borderTop: DIVIDER,
                cursor: "pointer",
            }}
        >
            {image && (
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
            )}
            <div style={{ minWidth: 0, display: "flex", flexDirection: "column", gap: "4px" }}>
                <div
                    style={{
                        color: HEADING,
                        fontSize: big ? "16px" : "14px",
                        fontWeight: 600,
                        lineHeight: 1.3,
                    }}
                >
                    {item.title}
                </div>
                <div style={{ color: MUTED, fontSize: "12px" }}>
                    {item.feedlabel} · {formatDate(item.date)}
                </div>
                <div style={{ color: TEXT, fontSize: big ? "13px" : "12px", lineHeight: 1.45 }}>{body}</div>
            </div>
        </div>
    );
}
