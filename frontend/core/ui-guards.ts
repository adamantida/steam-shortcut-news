/**
 * Pure guards shared by the page, the news card and the achievements panel.
 *
 * They answer the two questions the page, the card and the panel must settle
 * after a click or an await. Plain functions, so the Node suite can test the
 * decision without a renderer.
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
