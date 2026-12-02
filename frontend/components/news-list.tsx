import { isUpdatePost, type NewsItem } from "../core/steam";
import { MUTED, SPACE, TYPE } from "../core/theme";
import { NewsRow } from "./news-row";

export function NewsList(props: {
    items: NewsItem[];
    emptyText: string;
    big?: boolean;
    fallbackImage?: string;
    /** Rows that appeared since the last visit, keyed by gid or url (#94). */
    unreadGids?: Set<string>;
}): JSX.Element {
    if (props.items.length === 0) {
        return (
            <div
                className="scn-card"
                style={{
                    padding: SPACE.md + "px " + SPACE.md + "px",
                    color: MUTED,
                    fontSize: TYPE.bodyLarge,
                    lineHeight: 1.5,
                }}
            >
                {props.emptyText}
            </div>
        );
    }

    return (
        <div style={{ display: "flex", flexDirection: "column", paddingBottom: SPACE.sm }}>
            {props.items.map((item) => (
                <NewsRow
                    key={item.gid || item.url}
                    item={item}
                    big={props.big}
                    fallbackImage={props.fallbackImage}
                    unread={props.unreadGids?.has(item.gid || item.url) === true}
                />
            ))}
        </div>
    );
}

/** Only patch notes and changelogs, never every community announcement. */
export function UpdatesList(props: { items: NewsItem[]; emptyText: string }): JSX.Element {
    const updates = props.items.filter(isUpdatePost);
    return <NewsList items={updates} emptyText={props.emptyText} />;
}
