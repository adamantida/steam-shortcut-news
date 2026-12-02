import { Fragment } from "react";
import { groupNewsByDate } from "../core/news-group";
import { isUpdatePost, type NewsItem } from "../core/steam";
import { MUTED, SPACE, TYPE } from "../core/theme";
import { useUiStrings } from "../core/use-language";
import { NewsRow, type NewsRowKind } from "./news-row";

/**
 * The news list in the Steam-store style (#101): one date header per day, then
 * that day's posts. Rows carry their own picture; a post without one is text.
 */
export function NewsList(props: {
    items: NewsItem[];
    emptyText: string;
    big?: boolean;
    /** Rows that appeared since the last visit, keyed by gid or url (#94). */
    unreadGids?: Set<string>;
    kind?: NewsRowKind;
}): JSX.Element {
    const ui = useUiStrings();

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
        <div className="scn-news-list" style={{ display: "flex", flexDirection: "column", paddingBottom: SPACE.sm }}>
            {groupNewsByDate(props.items).map((group) => {
                const header = ui.dateGroup(group.date);
                return (
                    <Fragment key={group.key || "unknown"}>
                        {header ? (
                            <div className="scn-date-group" style={{ textAlign: "left" }}>
                                {header}
                            </div>
                        ) : null}
                        {group.items.map((item) => (
                            <NewsRow
                                key={item.gid || item.url}
                                item={item}
                                kind={props.kind === "update" || item.kind === "update" ? "update" : "news"}
                                big={props.big}
                                unread={props.unreadGids?.has(item.gid || item.url) === true}
                            />
                        ))}
                    </Fragment>
                );
            })}
        </div>
    );
}

/** Only patch notes and changelogs, rendered with the update row design. */
export function UpdatesList(props: { items: NewsItem[]; emptyText: string }): JSX.Element {
    const updates = props.items.filter((item) => item.kind === "update" || isUpdatePost(item));
    return <NewsList items={updates} emptyText={props.emptyText} kind="update" />;
}
