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

    const achievement = moduleMatching(
        (exports) =>
            Boolean(exports.RightAchievementSection)
            && Boolean(exports.ProgressRow)
            && Boolean(exports.IconRow)
            && Boolean(exports.TopSection),
    );
    if (!achievement.RightAchievementSection) {
        return { section: {}, header: {}, achievement: {}, icon: {} };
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
        return { section: {}, header: {}, achievement: {}, icon: {} };
    }

    cached = { section, header, achievement, icon };
    return cached;
}

function isVisibleSection(element: HTMLElement, viewportWidth: number): boolean {
    const rect = element.getBoundingClientRect();
    if (rect.width < 240 || rect.width > 500 || rect.height < 20) {
        return false;
    }
    if (rect.left < viewportWidth * 0.55) {
        return false;
    }
    return rect.bottom > 0;
}

const NOTES_HEADING = /^\s*(ЗАМЕТКИ|ЗАПИСИ И СКРИНШОТЫ|NOTES|SCREENSHOTS AND ARTWORK|SCREENSHOTS|ARTWORK)\s*$/i;

function textFallback(doc: Document, viewportWidth: number): RightColumnAnchor | null {
    for (const node of Array.from(doc.querySelectorAll<HTMLElement>("div"))) {
        const text = (node.textContent ?? "").trim();
        if (text.length > 80 || !NOTES_HEADING.test(text)) {
            continue;
        }

        let section: HTMLElement | null = node;
        for (let depth = 0; depth < 6 && section; depth += 1) {
            const rect = section.getBoundingClientRect();
            if (rect.width >= 240 && rect.width <= 500 && rect.height >= 50 && rect.left >= viewportWidth * 0.55) {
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

        return textFallback(doc, viewportWidth);
    } catch {
        return null;
    }
}
