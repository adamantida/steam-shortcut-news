/**
 * Date grouping for the news list (#101).
 *
 * Steam's store news feed puts one date header above every day's posts. The API
 * answers newest first, so grouping consecutive items by their local calendar
 * day is enough; a post with an unusable date joins the neighbouring group
 * instead of inventing a header.
 */
import type { NewsItem } from "./steam";

export type NewsGroup = {
    /** Local calendar day (YYYY-MM-DD), stable as a React key. */
    key: string;
    /** Unix seconds of the first post in the group, for the date header. */
    date: number;
    items: NewsItem[];
};

function dayKey(unixSeconds: number): string {
    if (!Number.isFinite(unixSeconds) || unixSeconds <= 0) {
        return "";
    }
    const date = new Date(unixSeconds * 1000);
    if (!Number.isFinite(date.getTime())) {
        return "";
    }
    const month = String(date.getMonth() + 1).padStart(2, "0");
    const day = String(date.getDate()).padStart(2, "0");
    return date.getFullYear() + "-" + month + "-" + day;
}

/** Consecutive posts from the same local day, in the order they arrived. */
export function groupNewsByDate(items: NewsItem[]): NewsGroup[] {
    const groups: NewsGroup[] = [];
    for (const item of items) {
        const key = dayKey(item.date);
        const last = groups[groups.length - 1];
        if (last && last.key === key) {
            last.items.push(item);
        } else {
            groups.push({ key, date: item.date, items: [item] });
        }
    }
    return groups;
}
