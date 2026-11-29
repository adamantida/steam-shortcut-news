/** Pure formatters shared by the page, the card and the achievement views. */

export function formatDate(unixSeconds: number): string {
    if (!Number.isFinite(unixSeconds) || unixSeconds <= 0) {
        return "";
    }
    try {
        return new Date(unixSeconds * 1000).toLocaleDateString();
    } catch {
        return "";
    }
}

export function formatDateTime(unixSeconds: number): string {
    if (!Number.isFinite(unixSeconds) || unixSeconds <= 0) {
        return "";
    }
    try {
        return new Date(unixSeconds * 1000).toLocaleString();
    } catch {
        return "";
    }
}

export function formatPercent(percent: number | undefined): string {
    if (percent === undefined || !Number.isFinite(percent)) {
        return "";
    }
    return String(Math.round(percent * 10) / 10) + "%";
}

export function formatCount(value: number, singular: string, plural?: string): string {
    const count = Number.isFinite(value) ? value : 0;
    return String(count) + " " + (count === 1 ? singular : plural ?? singular + "s");
}
