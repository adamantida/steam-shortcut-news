/**
 * The compact game-page panel model: the featured unlock and the two icon
 * rows. Pure — no React, no DOM — so the selection and overflow rules are
 * covered by Node tests instead of screenshots.
 */
import { achievementTotals, type AchievementTotals } from "./achievement-list";
import type { Achievement } from "./steam";

/**
 * One row of 36–38 px cells fits eight icons plus the overflow cell in the
 * right column; the locked row keeps a little more air.
 */
export const PANEL_EARNED_LIMIT = 8;
export const PANEL_LOCKED_LIMIT = 6;

export type PanelRow = {
    items: Achievement[];
    /** How many entries the row withholds; 0 when everything is visible. */
    overflow: number;
};

export type PanelView = {
    totals: AchievementTotals;
    /** The newest earned achievement; null when nothing is earned or progress is unknown. */
    featured: Achievement | null;
    /** "split" with a proven progress source, "all" for the list-only view. */
    mode: "split" | "all";
    earned: PanelRow;
    locked: PanelRow;
    all: PanelRow;
};

function stampOf(achievement: Achievement): number {
    const value = achievement.unlockTime;
    return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 0;
}

/**
 * The newest earned achievement. Ties keep the schema order (the first one
 * wins) and a game with nothing earned has no featured card at all.
 */
export function latestUnlock(list: Achievement[]): Achievement | null {
    let best: Achievement | null = null;
    let bestStamp = 0;
    for (const achievement of list) {
        if (achievement.unlocked !== true) {
            continue;
        }
        const stamp = stampOf(achievement);
        if (best === null || stamp > bestStamp) {
            best = achievement;
            bestStamp = stamp;
        }
    }
    return best;
}

function rowOf(items: Achievement[], limit: number): PanelRow {
    const visible = limit > 0 ? items.slice(0, limit) : [];
    return { items: visible, overflow: Math.max(0, items.length - visible.length) };
}

/**
 * The compact panel: totals, the featured unlock and the earned/locked rows.
 * Without a proven progress source there is one neutral row and no featured
 * card — a list-only game must not fake an unlock.
 */
export function panelView(list: Achievement[], progressKnown: boolean): PanelView {
    const totals = achievementTotals(list);
    if (!progressKnown) {
        return {
            totals,
            featured: null,
            mode: "all",
            earned: { items: [], overflow: 0 },
            locked: { items: [], overflow: 0 },
            all: rowOf(list, PANEL_EARNED_LIMIT),
        };
    }

    const earned = list.filter((achievement) => achievement.unlocked === true);
    const locked = list.filter((achievement) => achievement.unlocked !== true);
    return {
        totals,
        featured: latestUnlock(list),
        mode: "split",
        earned: rowOf(earned, PANEL_EARNED_LIMIT),
        locked: rowOf(locked, PANEL_LOCKED_LIMIT),
        all: { items: [], overflow: 0 },
    };
}
