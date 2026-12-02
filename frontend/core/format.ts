/**
 * Pure formatters shared by the page, the card and the achievement views.
 *
 * The locale and plural rules live in frontend/core/strings.ts next to the
 * dictionary (that module is import-free so the loader-less test can load it);
 * this module is their public formatting façade.
 */
import { localizedDate, localizedDateTime } from "./strings";

export { localeFor, plural } from "./strings";

/** Locale short date for a Steam timestamp; "" when the value is unusable. */
export function formatDate(unixSeconds: number, language?: string | null): string {
    return localizedDate(unixSeconds, language);
}

/** Locale date and time for a Steam timestamp; "" when the value is unusable. */
export function formatDateTime(unixSeconds: number, language?: string | null): string {
    return localizedDateTime(unixSeconds, language);
}
