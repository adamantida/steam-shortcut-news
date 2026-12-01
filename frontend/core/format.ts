/**
 * Pure formatters shared by the page, the card and the achievement views.
 *
 * The locale and plural rules live in frontend/core/strings.ts next to the
 * dictionary (that module is import-free so the loader-less test can load it);
 * this module is their public formatting façade.
 */
import { formatBytes, formatPercentValue, localizedDate, localizedDateTime, plural } from "./strings";

export { localeFor, plural } from "./strings";

/** Locale short date for a Steam timestamp; "" when the value is unusable. */
export function formatDate(unixSeconds: number, language?: string | null): string {
    return localizedDate(unixSeconds, language);
}

/** Locale date and time for a Steam timestamp; "" when the value is unusable. */
export function formatDateTime(unixSeconds: number, language?: string | null): string {
    return localizedDateTime(unixSeconds, language);
}

/** Human size: "1.5 MB" in EN, "1,5 МБ" in RU; "0 B" for an absent value. */
export function formatSize(size: number, language?: string | null): string {
    return formatBytes(size, language);
}

/** "12.5%" or "" for an absent value. */
export function formatPercent(percent: number | undefined): string {
    return formatPercentValue(percent);
}

/** "3 games" / "1 game"; English grammar, kept for the existing call sites. */
export function formatCount(value: number, singular: string, pluralWord?: string): string {
    const count = Number.isFinite(value) ? value : 0;
    const word = pluralWord ?? singular + "s";
    return String(count) + " " + plural(count, "english", singular, word, word);
}
