/**
 * Which list the game-page card shows on its Updates tab (#99).
 *
 * The full page prefers SteamDB's build feed and falls back to Steam's own news
 * filtered to patch notes; the card must make the same choice. Keeping it here
 * lets the Node suite prove the rule without a renderer.
 */
import { patchNoteToNewsItem, type PatchNote } from "./rss";
import { isUpdatePost, type NewsItem } from "./steam";

export type CardUpdatesSource = "steamdb" | "news";

export type CardUpdates = {
    /** Where the rows came from, for the source chip. */
    source: CardUpdatesSource;
    items: NewsItem[];
};

/**
 * SteamDB patch notes win when the feed answered; otherwise the card falls back
 * to the news feed filtered to patch notes. An empty feed and a failed one both
 * fall back, exactly like the page.
 */
export function cardUpdates(patchNotes: PatchNote[], news: NewsItem[]): CardUpdates {
    if (patchNotes.length > 0) {
        return { source: "steamdb", items: patchNotes.map(patchNoteToNewsItem) };
    }
    return { source: "news", items: news.filter(isUpdatePost) };
}
