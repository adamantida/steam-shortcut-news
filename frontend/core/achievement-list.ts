/**
 * The achievement list model shared by the plugin page tab, the game-page
 * right-column panel and the news-card strip.
 *
 * Pure: no React, no DOM, no Steam globals. Everything the list does — the
 * rarity threshold, the earned/locked split, the filter, the search and the
 * four sort orders — is decided here, so the behaviour is covered by Node tests
 * instead of screenshots.
 */
import type { Achievement } from "./steam";
import { localeFor } from "./strings";

/** Steam calls an achievement rare when at most 10% of players unlocked it. */
export const RARE_PERCENT = 10;

export type AchievementFilter = "all" | "earned" | "locked" | "rare" | "common";
export type AchievementSort = "default" | "rarity" | "unlocked" | "name";
export type AchievementGroupKey = "all" | "earned" | "locked";

export type AchievementGroup = {
    key: AchievementGroupKey;
    items: Achievement[];
};

export type AchievementTotals = {
    total: number;
    /** Only a proven `true`; `null` (no progress source) is neither earned nor locked. */
    earned: number;
    /** Only a proven `false`; `null` is not "locked", it is unknown. */
    locked: number;
    rareEarned: number;
    rareTotal: number;
    /** Entries with a known worldwide percentage; 0 means rarity is unavailable. */
    rarityKnown: number;
};

export type AchievementListOptions = {
    filter: AchievementFilter;
    sort: AchievementSort;
    query: string;
    showHidden: boolean;
    /** The localized "Hidden achievement" label; a concealed row must not leak its real text. */
    hiddenLabel: string;
    /** True when a progress source proved earned/locked; false is the list-only view. */
    progressKnown: boolean;
    language?: string | null;
};

export type AchievementList = {
    groups: AchievementGroup[];
    totals: AchievementTotals;
    /** Rows after the filter and the search, before the group split. */
    shown: number;
};

function percentOf(achievement: Achievement): number | undefined {
    const value = achievement.globalPercent;
    return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

/** Rarity is public data: an unknown percentage is "unknown", never "rare". */
export function isRare(achievement: Achievement): boolean {
    const percent = percentOf(achievement);
    return percent !== undefined && percent <= RARE_PERCENT;
}

/** Counts over the full list; the header keeps these while the list is filtered. */
export function achievementTotals(list: Achievement[]): AchievementTotals {
    let earned = 0;
    let locked = 0;
    let rareEarned = 0;
    let rareTotal = 0;
    let rarityKnown = 0;

    for (const achievement of list) {
        if (achievement.unlocked === true) {
            earned += 1;
        } else if (achievement.unlocked === false) {
            locked += 1;
        }

        if (percentOf(achievement) === undefined) {
            continue;
        }
        rarityKnown += 1;
        if (isRare(achievement)) {
            rareTotal += 1;
            if (achievement.unlocked === true) {
                rareEarned += 1;
            }
        }
    }

    return { total: list.length, earned, locked, rareEarned, rareTotal, rarityKnown };
}

/**
 * Filters the toolbar may offer. The earned/locked split needs a real progress
 * source, and rarity needs at least one known percentage; offering either
 * without its data would paint an unknown state as a fact.
 */
export function availableFilters(progressKnown: boolean, rarityKnown: boolean): AchievementFilter[] {
    const filters: AchievementFilter[] = ["all"];
    if (progressKnown) {
        filters.push("earned", "locked");
    }
    if (rarityKnown) {
        filters.push("rare", "common");
    }
    return filters;
}

/** "By unlock date" is meaningless without proven progress. */
export function availableSorts(progressKnown: boolean): AchievementSort[] {
    return progressKnown
        ? ["default", "rarity", "unlocked", "name"]
        : ["default", "rarity", "name"];
}

function matchesFilter(achievement: Achievement, filter: AchievementFilter): boolean {
    switch (filter) {
        case "earned":
            return achievement.unlocked === true;
        case "locked":
            return achievement.unlocked === false;
        case "rare":
            return isRare(achievement);
        case "common": {
            const percent = percentOf(achievement);
            return percent !== undefined && percent > RARE_PERCENT;
        }
        default:
            return true;
    }
}

/** Hidden entries stay concealed until earned (or the setting reveals them). */
function isConcealed(achievement: Achievement, showHidden: boolean): boolean {
    return achievement.hidden && achievement.unlocked !== true && !showHidden;
}

/**
 * The text a row actually shows. The search runs on this, never on the raw
 * fields, so typing a hidden achievement's secret text finds nothing.
 */
function visibleText(achievement: Achievement, showHidden: boolean, hiddenLabel: string): string {
    if (isConcealed(achievement, showHidden)) {
        return hiddenLabel;
    }
    return achievement.displayName + "\n" + achievement.description;
}

function matchesQuery(achievement: Achievement, query: string, showHidden: boolean, hiddenLabel: string): boolean {
    if (query.length === 0) {
        return true;
    }
    return visibleText(achievement, showHidden, hiddenLabel).toLowerCase().includes(query);
}

function unlockStamp(achievement: Achievement): number | undefined {
    const value = achievement.unlockTime;
    return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : undefined;
}

function compareRarity(left: Achievement, right: Achievement): number {
    const a = percentOf(left);
    const b = percentOf(right);
    if (a === undefined && b === undefined) {
        return 0;
    }
    if (a === undefined) {
        return 1;
    }
    if (b === undefined) {
        return -1;
    }
    return a - b;
}

function compareUnlocked(left: Achievement, right: Achievement): number {
    const a = unlockStamp(left);
    const b = unlockStamp(right);
    if (a === undefined && b === undefined) {
        return 0;
    }
    if (a === undefined) {
        return 1;
    }
    if (b === undefined) {
        return -1;
    }
    return b - a;
}

function compareName(left: Achievement, right: Achievement, language: string | null | undefined): number {
    return left.displayName.localeCompare(right.displayName, localeFor(language), { sensitivity: "base" });
}

function compareFor(sort: AchievementSort, language: string | null | undefined) {
    switch (sort) {
        case "rarity":
            return compareRarity;
        case "unlocked":
            return compareUnlocked;
        case "name":
            return (left: Achievement, right: Achievement): number => compareName(left, right, language);
        default:
            return (): number => 0;
    }
}

/** A stable sort: equal keys keep the schema order Steam returned. */
function sortedCopy(list: Achievement[], sort: AchievementSort, language: string | null | undefined): Achievement[] {
    const compare = compareFor(sort, language);
    return list
        .map((achievement, index) => ({ achievement, index }))
        .sort((left, right) => compare(left.achievement, right.achievement) || left.index - right.index)
        .map((entry) => entry.achievement);
}

/**
 * One call for both surfaces: totals over the full list, then filter, search,
 * sort and the earned/locked split. Empty groups are omitted, so a filter that
 * matches nothing returns no groups instead of two empty headers.
 */
export function buildAchievementList(list: Achievement[], options: AchievementListOptions): AchievementList {
    const totals = achievementTotals(list);
    const query = options.query.trim().toLowerCase();
    const visible = list.filter(
        (achievement) =>
            matchesFilter(achievement, options.filter)
            && matchesQuery(achievement, query, options.showHidden, options.hiddenLabel),
    );
    const sorted = sortedCopy(visible, options.sort, options.language);

    const groups: AchievementGroup[] = [];
    if (options.progressKnown) {
        // A proven source answers true/false for every row (see buildAchievements);
        // a stray null is grouped with the locked rows but the row itself still
        // renders as unknown, never as a fake "not earned".
        const earned = sorted.filter((achievement) => achievement.unlocked === true);
        const locked = sorted.filter((achievement) => achievement.unlocked !== true);
        if (earned.length > 0) {
            groups.push({ key: "earned", items: earned });
        }
        if (locked.length > 0) {
            groups.push({ key: "locked", items: locked });
        }
    } else if (sorted.length > 0) {
        groups.push({ key: "all", items: sorted });
    }

    return { groups, totals, shown: sorted.length };
}
