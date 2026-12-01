/**
 * Pure guards shared by the page, the news card and the achievements panel.
 *
 * They answer the questions the page, the card and the panel must settle after a
 * click, an await or a store write. Plain functions, so the Node suite can test
 * the decision without a renderer.
 */

/**
 * True when a shortcut row click must start a new news load.
 *
 * Clicking the row that is already selected is a no-op: it must not clear the
 * news owner, because the news effect does not re-run for an unchanged
 * selection and the tab would wait for a claim that never comes back.
 */
export function shouldReloadNews(previous: number | null, next: number | null): boolean {
    return previous !== next;
}

/**
 * True only while an action's AppID is still the page's AppID.
 *
 * Async panel and card actions capture their AppID, await a backend call and
 * then write component state. A navigation in between would paint the previous
 * game's answer onto the new game, so every answer is re-checked here first.
 * `null` means "no game page is open", which is not the action's game: the
 * answer is dropped rather than written to a page that no longer shows it.
 */
export function stillOn(appid: number | null, current: number | null): boolean {
    return appid !== null && current !== null && appid === current;
}

/** The config fields the achievements load actually reads. */
export type AchievementLoadConfig = {
    apiKey: string;
    language: string;
    autoResolve: boolean;
    readEmulatorStores: boolean;
};

/**
 * The single dependency key of the achievements load (A3-2).
 *
 * The panel effect used to depend on the whole config and mapping objects, and
 * the store rebuilds both on every write, so a display-only setting (hidden
 * achievements, toasts, sound) or an unrelated mapping edit cleared the view and
 * repeated the whole load. Only the fields below can change the answer, so only
 * they belong in the key; everything else is read through a ref.
 *
 * The API key is the last field, so a key that contains the separator cannot
 * shift another field. The result is a React dependency only: it is never logged
 * or persisted.
 */
export function achievementsLoadKey(input: {
    appid: number | null;
    steamAppId: number | null;
    refresh: number;
    config: AchievementLoadConfig;
}): string {
    return [
        input.appid === null ? "-" : String(input.appid),
        input.steamAppId === null ? "-" : String(input.steamAppId),
        String(input.refresh),
        input.config.language,
        input.config.autoResolve ? "1" : "0",
        input.config.readEmulatorStores ? "1" : "0",
        input.config.apiKey || "",
    ].join("|");
}
