/** Runtime bridge to Steam's own right-column and achievement CSS modules. */
import { findModule } from "@steambrew/client";

export type SteamClassMap = Record<string, string>;

export type SteamAchievementStyles = {
    /** AppDetailsSection / AppDetailsSectionContainer / RightColumnSection. */
    section: SteamClassMap;
    /** SectionHeader / Label / LabelText. */
    header: SteamClassMap;
    /** The right-column achievements module. */
    achievement: SteamClassMap;
    /** Achievement icon wrapper and rare glow. */
    icon: SteamClassMap;
};

export type RightColumnAnchor = {
    /** The right column element that receives the host. */
    parent: HTMLElement;
    /** The section the host is inserted before (usually Notes). */
    before: HTMLElement;
};

let cached: SteamAchievementStyles | null = null;

/** How long an empty lookup is reused before the CSS modules are scanned again. */
export const STYLE_MISS_TTL_MS = 3000;

/** One shared empty answer; callers only read the maps. */
const EMPTY_STYLES: SteamAchievementStyles = { section: {}, header: {}, achievement: {}, icon: {} };

/** Epoch milliseconds before which a miss is not retried. */
let missUntil = 0;

function moduleMatching(predicate: (exports: SteamClassMap) => boolean): SteamClassMap {
    try {
        const found = findModule((exports: unknown) => {
            if (!exports || typeof exports !== "object") {
                return false;
            }
            try {
                return predicate(exports as SteamClassMap);
            } catch {
                return false;
            }
        });
        return found && typeof found === "object" ? (found as SteamClassMap) : {};
    } catch {
        return {};
    }
}

/**
 * Resolve Steam's hashed CSS module classes once the webpack runtime is ready.
 * Empty maps mean the client changed or the modules are not loaded yet; the
 * component falls back to its own layout instead of throwing.
 */
export function getSteamAchievementStyles(): SteamAchievementStyles {
    if (cached) {
        return cached;
    }

    // A miss used to re-run up to four findModule scans on every render, and the
    // side panel asks once per icon. Reuse the empty answer for a short window;
    // a successful lookup still replaces it as soon as the modules are ready.
    const now = Date.now();
    if (now < missUntil) {
        return EMPTY_STYLES;
    }

    const achievement = moduleMatching(
        (exports) =>
            Boolean(exports.RightAchievementSection)
            && Boolean(exports.ProgressRow)
            && Boolean(exports.IconRow)
            && Boolean(exports.TopSection),
    );
    if (!achievement.RightAchievementSection) {
        missUntil = now + STYLE_MISS_TTL_MS;
        return EMPTY_STYLES;
    }

    const section = moduleMatching(
        (exports) =>
            Boolean(exports.AppDetailsSection)
            && Boolean(exports.AppDetailsSectionContainer)
            && Boolean(exports.AppDetailsSectionHasLabel)
            && Boolean(exports.RightColumnSection)
            && Boolean(exports.Body),
    );
    const header = moduleMatching(
        (exports) => Boolean(exports.SectionHeader) && Boolean(exports.PadLeft) && Boolean(exports.LabelText),
    );
    const icon = moduleMatching(
        (exports) => Boolean(exports.AchievementIconWrapper) && Boolean(exports.RareAchievementIconGlowContainerRoot),
    );

    if (!section.RightColumnSection || !header.SectionHeader) {
        // The modules load together but give the next render a chance if one is late.
        missUntil = now + STYLE_MISS_TTL_MS;
        return EMPTY_STYLES;
    }

    cached = { section, header, achievement, icon };
    return cached;
}

function isVisibleSection(element: HTMLElement, viewportWidth: number): boolean {
    const rect = element.getBoundingClientRect();
    if (rect.width < 220 || rect.width > 560 || rect.height < 10) {
        return false;
    }
    if (rect.left < viewportWidth * 0.5) {
        return false;
    }
    return rect.bottom > 0;
}

const NOTES_HEADING = /(ЗАМЕТКИ|ЗАПИСИ|СКРИНШОТЫ|NOTES|SCREENSHOTS|ARTWORK)/i;

function textFallback(doc: Document, viewportWidth: number): RightColumnAnchor | null {
    for (const node of Array.from(doc.querySelectorAll<HTMLElement>("div"))) {
        const text = (node.textContent ?? "").trim();
        if (text.length === 0 || text.length > 140 || !NOTES_HEADING.test(text)) {
            continue;
        }

        let section: HTMLElement | null = node;
        for (let depth = 0; depth < 8 && section; depth += 1) {
            const rect = section.getBoundingClientRect();
            if (rect.width >= 220 && rect.width <= 560 && rect.height >= 40 && rect.left >= viewportWidth * 0.48) {
                const parent = section.parentElement;
                if (parent) {
                    return { parent, before: section };
                }
                return null;
            }
            section = section.parentElement;
        }
    }
    return null;
}


/** Last resort: the tallest visible right-side column container. */
function containerFallback(doc: Document, viewportWidth: number): RightColumnAnchor | null {
    let best: { element: HTMLElement; height: number } | null = null;

    for (const node of Array.from(doc.querySelectorAll<HTMLElement>("div"))) {
        const rect = node.getBoundingClientRect();
        if (rect.width < 220 || rect.width > 480 || rect.height < 100) {
            continue;
        }
        if (rect.left < viewportWidth * 0.55 || rect.top < 0) {
            continue;
        }
        if (!best || rect.height > best.height) {
            best = { element: node, height: rect.height };
        }
    }

    if (!best) {
        return null;
    }
    const first = best.element.firstElementChild;
    if (!(first instanceof HTMLElement)) {
        return null;
    }
    return { parent: best.element, before: first };
}

/**
 * Find the right column by Steam's own section class, with a text fallback for
 * a changed class hash. Never walks into the left content area.
 */
export function findRightColumnAnchor(
    doc: Document | null | undefined,
    rightColumnSectionClass?: string,
): RightColumnAnchor | null {
    if (!doc) {
        return null;
    }

    try {
        const view = doc.defaultView;
        const viewportWidth = view?.innerWidth ?? 0;
        if (viewportWidth <= 0) {
            return null;
        }

        if (rightColumnSectionClass) {
            const groups = new Map<HTMLElement, { before: HTMLElement; left: number; top: number }[]>();

            for (const node of Array.from(doc.querySelectorAll<HTMLElement>("." + rightColumnSectionClass))) {
                if (!node.isConnected || !isVisibleSection(node, viewportWidth)) {
                    continue;
                }
                const before = node.parentElement;
                const parent = before?.parentElement;
                if (!before || !parent) {
                    continue;
                }
                const rect = node.getBoundingClientRect();
                const list = groups.get(parent) ?? [];
                list.push({ before, left: rect.left, top: rect.top });
                groups.set(parent, list);
            }

            let best: { parent: HTMLElement; before: HTMLElement; score: number } | null = null;
            for (const [parent, items] of groups) {
                items.sort((left, right) => left.top - right.top);
                if (items.length === 0) {
                    continue;
                }
                const score = items[0].left;
                if (!best || score > best.score) {
                    best = { parent, before: items[0].before, score };
                }
            }

            if (best) {
                return { parent: best.parent, before: best.before };
            }
        }

        return textFallback(doc, viewportWidth) ?? containerFallback(doc, viewportWidth);
    } catch {
        return null;
    }
}


function firstKeys(map: SteamClassMap): string[] {
    return Object.keys(map).slice(0, 16);
}

/** Compact diagnostic: which CSS-module class keys the lookup can see. */
export function describeSteamStyles(): string {
    const styles = getSteamAchievementStyles();
    return JSON.stringify({
        achievement: firstKeys(styles.achievement),
        section: firstKeys(styles.section),
        header: firstKeys(styles.header),
        icon: firstKeys(styles.icon),
    });
}

/**
 * Compact diagnostic: where the right column was expected in the live DOM.
 * Deliberately avoids walking every div and reading its layout box: the old
 * version measured the whole page twice for a single give-up warning.
 */
export function describeRightColumnLayout(doc: Document | null | undefined, styles: SteamAchievementStyles): string {
    if (!doc) {
        return "no-document";
    }
    try {
        const viewportWidth = doc.defaultView?.innerWidth ?? 0;
        const sectionClass = styles.section.RightColumnSection;
        return JSON.stringify({
            viewportWidth,
            url: String(doc.URL ?? "").slice(0, 160),
            sectionClass: sectionClass ?? "",
            sectionAll: sectionClass ? doc.querySelectorAll("." + sectionClass).length : 0,
        });
    } catch (error) {
        return "diagnostic-failed: " + String(error);
    }
}
