import { isUpdatePost, type NewsItem } from "../core/steam";
import { MUTED } from "../core/theme";
import { NewsRow } from "./news-row";

export function NewsList(props: { items: NewsItem[]; emptyText: string; big?: boolean }): JSX.Element {
    if (props.items.length === 0) {
        return <div style={{ color: MUTED, padding: "12px 0", fontSize: "13px" }}>{props.emptyText}</div>;
    }

    return (
        <div style={{ display: "flex", flexDirection: "column", paddingBottom: "12px" }}>
            {props.items.map((item) => (
                <NewsRow key={item.gid || item.url} item={item} big={props.big} />
            ))}
        </div>
    );
}

/** Only patch notes and changelogs, never every community announcement. */
export function UpdatesList(props: { items: NewsItem[]; emptyText?: string }): JSX.Element {
    const updates = props.items.filter(isUpdatePost);
    return (
        <NewsList
            items={updates}
            emptyText={props.emptyText ?? "No update announcements in the recent news feed. The News tab may still have something."}
        />
    );
}
