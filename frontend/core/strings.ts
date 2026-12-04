/**
 * The one EN/RU dictionary for every user-facing surface: page, card, news rows,
 * settings, error boundary, achievements view/strip/panel/toast, failures,
 * ownership, progress and source labels.
 *
 * This module is deliberately a leaf: its only imports are type-only, so
 * \`node --test tests/strings.test.mjs\` can load it with plain type stripping,
 * without the bundler and without a test loader. The language primitives the
 * formatters need (localeFor, plural, percent text, localized dates) live here
 * for the same reason; frontend/core/format.ts re-exports them and adds the
 * public formatDate/formatDateTime wrappers.
 */
import type { ApiFailure } from "./errors";
import type { ProgressSource } from "./steam";

/** Failure kinds the UI knows about: the API layer's own plus the #10 additions. */
export type FailureKind = ApiFailure["kind"] | "invalid-url" | "internal" | "not-allowed";

/** Structural view of ApiFailure so the dictionary never needs a runtime import. */
export type FailureLike = {
    kind: FailureKind;
    status?: number;
    message?: string;
};

/** The two bulk overlay actions the settings panel can run over every shortcut. */
export type BulkOverlayAction = "install" | "remove";

/** Every label and every language-bound formatter the plugin renders. */
export type UiStrings = {
    // Product chrome
    readonly pluginTitle: string;
    readonly settingsIntro: string;
    readonly footer: string;
    readonly errorBoundary: string;

    // Tabs and buttons
    readonly news: string;
    readonly updates: string;
    readonly achievements: string;
    readonly refresh: string;
    readonly retry: string;
    readonly more: string;
    readonly less: string;
    readonly openPage: string;
    readonly openKeyPage: string;
    readonly setAppId: string;
    readonly clearMatch: string;
    readonly rescan: string;
    readonly apply: string;
    readonly cancel: string;
    readonly collapseCard: string;
    readonly expandCard: string;
    readonly openAchievements: string;

    // Loading, empty and error states
    readonly loading: string;
    readonly loadingNews: string;
    readonly loadingUpdates: string;
    readonly loadingAchievements: string;
    readonly checking: string;
    readonly findingGame: string;
    readonly noNews: string;
    readonly noUpdates: string;
    readonly noAchievements: string;
    readonly noKey: string;
    readonly noKeyShort: string;
    readonly noKeyLong: string;
    readonly noKeyTitle: string;
    readonly hiddenAchievement: string;
    readonly achievementsUnavailable: string;
    readonly achievementsUnavailableForShortcut: string;
    readonly achievementsListFailed: string;
    readonly progressUnavailable: string;
    readonly listOnly: string;
    readonly listOnlyBadge: string;
    readonly localSchemaBadge: string;
    readonly localSchemaNote: string;

    // Library, matching and notices
    readonly noShortcutsTitle: string;
    readonly noShortcutsBody: string;
    readonly libraryUnknownTitle: string;
    readonly libraryUnknownBody: string;
    readonly libraryLoading: string;
    readonly notLinkedToSteam: string;
    readonly notLinkedTitle: string;
    readonly invalidAppId: string;
    readonly mappingNoneAuto: string;
    readonly mappingNoneManual: string;
    readonly mappingVerified: string;
    readonly mappingUnverified: string;
    readonly setAppIdHint: string;
    readonly noMatchAuto: string;
    readonly noMatchManual: string;
    readonly noMatchYetNotice: string;
    readonly noMatchFailedNotice: string;
    readonly matchClearedNotice: string;
    readonly rescanEmpty: string;
    readonly achievementsLoadFailedNotice: string;
    readonly achievementsNeedMatch: string;
    readonly noMatchNewsEmpty: string;
    readonly refreshedNotice: string;
    readonly refreshFailedNotice: string;

    // Matching / rescan sentences that carry values
    readonly cardNewsTitle: (name: string) => string;
    readonly cardNoMatchTitle: (name: string) => string;
    readonly mappingSummary: (name: string, steamAppId: number) => string;
    readonly manualVerifyFailed: (steamAppId: number, reason: string) => string;
    readonly manualGated: (steamAppId: number) => string;
    readonly manualNotGame: (steamAppId: number, type: string) => string;
    readonly manualMatched: (name: string) => string;
    readonly rescanFound: (count: number) => string;
    readonly remainingAchievements: (count: number) => string;

    // Achievement panel, list rows and toast
    readonly title: string;
    readonly toastUnlocked: string;
    /** How many notifications wait behind the one on screen (screen-reader text). */
    readonly toastQueued: (count: number) => string;
    readonly unlocked: (unlocked: number, total: number, percent: number) => string;
    readonly allUnlocked: (total: number) => string;
    readonly rare: (count: number) => string;
    readonly locked: string;
    readonly viewAll: string;
    readonly local: (source: string) => string;
    readonly error: string;
    readonly ofPlayers: (percent: number) => string;
    readonly unlockedOn: (date: string) => string;
    readonly otherStores: (names: string[]) => string;
    readonly progressFromEmulator: (source: string) => string;
    readonly progressReadFromEmulator: (source: string) => string;

    // 0.9.20: achievement list groups, filters, sorting and search
    readonly achievementsFilterLabel: string;
    readonly achievementsSortLabel: string;
    readonly achievementsFilterAll: string;
    readonly achievementsFilterEarned: string;
    readonly achievementsFilterLocked: string;
    readonly achievementsFilterRare: string;
    readonly achievementsFilterCommon: string;
    readonly achievementsSortDefault: string;
    readonly achievementsSortRarity: string;
    readonly achievementsSortUnlocked: string;
    readonly achievementsSortName: string;
    readonly achievementsSearchPlaceholder: string;
    readonly achievementsSearchLabel: string;
    readonly achievementsNoMatch: string;
    readonly achievementsResetFilters: string;
    readonly achievementsRareBadge: string;
    readonly achievementsShowLess: string;
    readonly achievementsGroupEarned: (count: number) => string;
    readonly achievementsGroupLocked: (count: number) => string;
    readonly achievementsGroupAll: (count: number) => string;
    readonly achievementsShowAll: (count: number) => string;

    // 0.9.21: compact panel service block and the redesigned page shell
    readonly serviceTitle: string;
    readonly serviceExpand: string;
    readonly serviceCollapse: string;
    readonly serviceActionNeeded: string;
    readonly pageGamesCount: (count: number) => string;
    readonly pageSearchGames: string;

    // Emulator schema fix and overlay offers
    readonly fixTitle: string;
    readonly fixBody: string;
    readonly fixAction: string;
    readonly fixDecline: string;
    readonly fixConfirmBody: (path: string, count: number) => string;
    readonly fixConfirm: string;
    readonly fixCancel: string;
    readonly fixDone: (count: number) => string;
    readonly fixExists: string;
    readonly fixFailed: string;
    readonly fixStalePath: string;
    readonly fixRuneManaged: (emulator: string) => string;
    readonly fixRuneEmpty: (emulator: string) => string;
    readonly fixRuneTry: string;
    readonly fixNoEmulator: string;
    readonly fixStoreEmpty: string;
    readonly overlayTitle: string;
    readonly overlayBody: string;
    readonly overlayInstalled: string;
    readonly overlayInstall: string;
    readonly overlayRemove: string;
    readonly overlayTest: string;
    readonly overlayHide: string;
    readonly overlayShow: string;
    readonly overlayTestSent: string;
    readonly overlayRegularGse: string;
    readonly overlayInstalledBlocked: string;
    readonly overlayGseHint: string;
    readonly overlayDownloadGse: string;
    readonly overlayCheckAgain: string;
    readonly overlayRendererLimit: string;
    readonly overlayFailed: string;
    readonly overlayLoaderHint: string;
    readonly overlayLoaderConflict: string;
    readonly overlayLoaderNot64: string;
    readonly overlayLoaderMissing: string;
    readonly overlayIconsCount: (count: number, expected: number) => string;
    readonly overlaySavesFound: (source: string, files: number) => string;
    readonly overlaySavesCopy: string;
    readonly overlaySavesCopied: (count: number) => string;
    readonly overlaySavesDismiss: string;
    readonly overlaySavesFailed: string;
    readonly overlayAchievementsFound: (source: string, count: number) => string;
    readonly overlayAchievementsCopy: string;
    readonly overlayAchievementsCopied: (count: number) => string;
    readonly overlayAchievementsFailed: string;

    // Settings
    readonly apiKeyLabel: string;
    readonly apiKeyDescription: string;
    /** A2-9: where the key is kept and where it is sent. */
    readonly apiKeyStorage: string;
    readonly saveAndTest: string;
    readonly testing: string;
    readonly pasteKeyFirst: string;
    readonly checkingKey: string;
    readonly keyWorks: (games: number) => string;
    readonly libraryUnavailable: string;
    readonly libraryPrivate: string;
    readonly languageLabel: string;
    readonly languageDescription: string;
    readonly useClientLanguage: string;
    readonly clientReports: (language: string) => string;
    readonly autoResolveLabel: string;
    readonly autoResolveDescription: string;
    readonly hiddenLabel: string;
    readonly hiddenDescription: string;
    readonly emulatorLabel: string;
    readonly emulatorDescription: string;
    readonly toastsLabel: string;
    readonly toastsDescription: string;
    readonly toastPreviewLabel: string;
    readonly toastPreviewDescription: string;
    readonly showTestToast: string;
    readonly testAchievement: string;
    readonly openNewsPage: string;
    readonly clearCache: string;
    readonly cacheCleared: string;
    readonly cacheBackendDown: string;
    readonly resetMatches: string;
    readonly confirmResetMatches: string;
    readonly matchesReset: string;
    readonly resetEmulatorFixes: string;
    readonly emulatorFixesCleared: string;
    readonly resetSettings: string;
    readonly confirmResetSettings: string;
    readonly settingsReset: string;
    /** A2-2: the store refused the write, so the setting did not apply. */
    readonly configSaveFailed: string;

    // Notification sound and the plugin's own data folder (0.9.0, #27/#28)
    readonly soundLabel: string;
    readonly soundDescription: string;
    readonly soundLibrary: string;
    readonly soundListEmpty: string;
    readonly soundRefresh: string;
    readonly soundPlay: string;
    readonly soundReset: string;
    readonly soundResetDone: string;
    readonly soundSelectFailed: string;
    readonly soundNotFound: string;
    readonly soundDefaultPreset: string;
    readonly soundNoAppData: string;
    readonly soundUnavailable: string;
    readonly soundLoadFailed: string;
    readonly dataLabel: string;
    readonly dataDescription: string;
    readonly dataEmpty: string;
    readonly dataClear: string;
    readonly dataConfirmClear: string;
    readonly dataClearFailed: string;
    readonly dataRestore: (emulator: string) => string;
    readonly dataRestoreHint: (emulator: string) => string;
    readonly pluginCopyBadge: string;

    // Bulk overlay install/remove across every shortcut (0.9.10)
    readonly bulkOverlayLabel: string;
    readonly bulkOverlayDescription: string;
    readonly bulkOverlayInstall: string;
    readonly bulkOverlayRemove: string;
    readonly bulkOverlayConfirmRemove: string;
    readonly bulkOverlayNoLibrary: string;

    // Updates tab: SteamDB patch notes and the manual version record (0.9.1)
    readonly updatesSourceSteamDb: string;
    readonly updatesSourceSteam: string;
    readonly updatesBadge: string;
    readonly versionLabel: string;
    readonly versionNotSet: string;
    readonly versionEdit: string;
    readonly versionSave: string;
    readonly versionLatestUnknown: string;
    readonly versionManualNote: string;
    readonly versionCurrent: string;
    readonly versionSaved: string;
    readonly versionSaveFailed: string;
    readonly versionNoData: string;
    readonly patchNotesEmpty: string;

    // Language-bound helpers (#23 ownership text is source-aware)
    readonly failureText: (failure: FailureLike | null | undefined) => string;
    readonly ownedText: (owned: boolean | null, source?: ProgressSource | null) => string | null;
    readonly progressSummary: (source: ProgressSource | null, unlocked: number, total: number) => string;
    readonly sourceLabel: (source: string) => string;
    readonly emulatorBadgeText: (source: string) => string;
    readonly date: (unixSeconds: number) => string;
    /** Locale date and time without seconds, for achievement unlock rows. */
    readonly dateTime: (unixSeconds: number) => string;
    readonly plural: (count: number, one: string, few: string, many: string) => string;
    readonly soundFolder: (dir: string) => string;
    readonly soundSelected: (name: string) => string;
    readonly dataRoot: (path: string) => string;
    readonly dataTotal: (size: string, games: number) => string;
    readonly dataCleared: (removed: number, size: string) => string;
    readonly dataRestored: (entries: number) => string;
    readonly dataRestoreFailed: (reason: string) => string;
    readonly pluginCopyUpdated: (date: string) => string;
    readonly bytes: (size: number) => string;
    readonly versionLatest: (buildId: string, date: string) => string;
    readonly versionUpdateBanner: (buildId: string) => string;
    readonly updateToastTitle: (gameName: string) => string;
    readonly updateToastBuild: (buildId: string) => string;
    readonly bulkOverlayProgress: (action: BulkOverlayAction, done: number, total: number) => string;
    readonly bulkOverlaySummary: (
        action: BulkOverlayAction,
        done: number,
        skipped: number,
        failed: number,
        names: string[],
    ) => string;

    // 0.9.14: unread news, manual match, home shelf; 0.9.16: store-style rows
    readonly newsUnread: string;
    readonly newsUnreadBadge: string;
    readonly manualConfirmTitle: string;
    readonly manualConfirmBody: (name: string, steamAppId: number) => string;
    readonly manualConfirmHint: string;
    readonly manualConfirmYes: string;
    readonly manualConfirmNo: string;
    readonly shelfTitle: string;
    readonly shelfOpenPage: string;

    // 0.9.16: Steam-store news design
    readonly newsLabel: string;
    readonly updateLabel: string;
    readonly updateBuild: (buildId: string) => string;
    readonly dateGroup: (unixSeconds: number) => string;
};

// ---------------------------------------------------------------------------
// Language primitives (shared with frontend/core/format.ts)
// ---------------------------------------------------------------------------

/** True for the Steam language name and for ISO code / region forms. */
export function isRussianLanguage(language: string | null | undefined): boolean {
    const value = typeof language === "string" ? language.trim().toLowerCase() : "";
    return value === "russian" || value === "ru" || value.startsWith("ru-") || value.startsWith("ru_");
}

/**
 * The emulator name shown to the player for a store kind. The restore button
 * writes into the running emulator's store, so the label must name it instead
 * of always saying "Goldberg".
 */
export function emulatorLabel(kind: string | null | undefined): string {
    const value = typeof kind === "string" ? kind.trim().toLowerCase() : "";
    if (value === "gse") {
        return "GSE";
    }
    if (value === "goldberg") {
        return "Goldberg";
    }
    return "GSE/Goldberg";
}

/** ru-RU for Russian, en-US for everything else. */
export function localeFor(language: string | null | undefined): string {
    return isRussianLanguage(language) ? "ru-RU" : "en-US";
}

/**
 * Russian 1 / 2-4 / 5+ and English singular/plural. Returns the requested word,
 * never a number, so a caller can build "5 shortcuts" or "5 ярлыков".
 */
export function plural(
    count: number,
    language: string | null | undefined,
    one: string,
    few: string,
    many: string,
): string {
    const value = Number.isFinite(count) ? Math.abs(Math.trunc(count)) : 0;
    if (!isRussianLanguage(language)) {
        return value === 1 ? one : many || few || one;
    }
    const mod10 = value % 10;
    const mod100 = value % 100;
    if (mod10 === 1 && mod100 !== 11) {
        return one;
    }
    if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) {
        return few;
    }
    return many || few || one;
}

/** "12.5%" or "" for an absent value. */
export function formatPercentValue(percent: number | undefined): string {
    if (percent === undefined || !Number.isFinite(percent)) {
        return "";
    }
    return String(Math.round(percent * 10) / 10) + "%";
}

/** Store-style date header: "1 DEC 2025" / "1 ДЕК. 2025 Г.". */
export function dateGroupIn(unixSeconds: number, language: string | null | undefined): string {
    if (!Number.isFinite(unixSeconds) || unixSeconds <= 0) {
        return "";
    }
    try {
        return new Date(unixSeconds * 1000)
            .toLocaleDateString(localeFor(language), { day: "numeric", month: "short", year: "numeric" })
            .toUpperCase();
    } catch {
        return "";
    }
}

/** Locale date; "" for an absent or impossible timestamp. */
export function localizedDate(unixSeconds: number, language: string | null | undefined): string {
    if (!Number.isFinite(unixSeconds) || unixSeconds <= 0) {
        return "";
    }
    try {
        return new Date(unixSeconds * 1000).toLocaleDateString(localeFor(language));
    } catch {
        return "";
    }
}

/** Locale date and time; "" for an absent or impossible timestamp. */
export function localizedDateTime(unixSeconds: number, language: string | null | undefined): string {
    if (!Number.isFinite(unixSeconds) || unixSeconds <= 0) {
        return "";
    }
    try {
        return new Date(unixSeconds * 1000).toLocaleString(localeFor(language));
    } catch {
        return "";
    }
}

/**
 * Locale date and time without seconds, the way Steam's own achievement rows
 * print an unlock: "20 апр. 2026 г., 23:58" / "Apr 20, 2026, 11:58 PM".
 * "" for an absent or impossible timestamp.
 */
export function localizedUnlockTime(unixSeconds: number, language: string | null | undefined): string {
    if (!Number.isFinite(unixSeconds) || unixSeconds <= 0) {
        return "";
    }
    try {
        return new Date(unixSeconds * 1000).toLocaleString(localeFor(language), {
            dateStyle: "medium",
            timeStyle: "short",
        });
    } catch {
        return "";
    }
}

const BYTE_UNITS_EN = ["B", "KB", "MB", "GB"];
const BYTE_UNITS_RU = ["Б", "КБ", "МБ", "ГБ"];

/** Human file size for the data panel: "1.5 MB" in EN, "1,5 МБ" in RU. */
export function formatBytes(size: number, language: string | null | undefined): string {
    const ru = isRussianLanguage(language);
    const units = ru ? BYTE_UNITS_RU : BYTE_UNITS_EN;
    let value = Number.isFinite(size) && size > 0 ? size : 0;
    let unit = 0;
    while (value >= 1024 && unit < units.length - 1) {
        value /= 1024;
        unit += 1;
    }
    let rounded = unit === 0 ? Math.round(value) : Math.round(value * 10) / 10;
    // A3-14: the unit is chosen before the rounding, so a value just below the
    // next unit used to print "1024 KB". Promote once more if it rounded up.
    if (unit < units.length - 1 && rounded >= 1024) {
        unit += 1;
        rounded = Math.round((rounded / 1024) * 10) / 10;
    }
    const text = String(rounded).replace(".", ru ? "," : ".");
    return text + " " + units[unit];
}

// ---------------------------------------------------------------------------
// Shared value formatters
// ---------------------------------------------------------------------------

/** Brand names stay untranslated in both languages. */
const SOURCE_BRANDS: Record<string, string> = {
    gse: "GSE",
    goldberg: "Goldberg",
    rune: "RUNE",
    codex: "CODEX",
    onlinefix: "OnlineFix",
};

function sourceLabelIn(source: string, language: string | null | undefined): string {
    const key = (source || "").toLowerCase();
    const brand = SOURCE_BRANDS[key];
    if (brand) {
        return brand;
    }
    if (key === "plugin") {
        return isRussianLanguage(language) ? "копия плагина" : "plugin copy";
    }
    const value = (source || "").trim();
    if (value) {
        return value;
    }
    return isRussianLanguage(language) ? "локальное хранилище" : "local store";
}

function localStoreText(source: string, language: string | null | undefined): string {
    const label = sourceLabelIn(source, language);
    return isRussianLanguage(language) ? "Локально: " + label + ", не Steam" : "Local — " + label + ", not Steam";
}

function progressSummaryIn(
    source: ProgressSource | null,
    unlocked: number,
    total: number,
    language: string | null | undefined,
): string {
    if (!Number.isFinite(total) || total <= 0) {
        return "";
    }
    const done = Number.isFinite(unlocked) ? Math.max(0, Math.trunc(unlocked)) : 0;
    if (source !== "steam" && source !== "emulator" && source !== "plugin") {
        return isRussianLanguage(language) ? "Только список достижений; личный прогресс недоступен." : "Achievement list only — personal progress is unavailable.";
    }
    if (isRussianLanguage(language)) {
        if (source === "plugin") {
            return done + " из " + String(total) + " открыто из копии плагина";
        }
        return source === "emulator"
            ? done + " из " + String(total) + " открыто локально"
            : done + " из " + String(total) + " открыто";
    }
    if (source === "plugin") {
        return done + " of " + String(total) + " unlocked from the plugin copy";
    }
    return source === "emulator"
        ? done + " of " + String(total) + " unlocked locally"
        : done + " of " + String(total) + " unlocked";
}

/**
 * #23: ownership text is source-aware. "Not in your Steam library, so this
 * account has no progress" must never sit above a working local progress bar,
 * so emulator progress gets a Steam-specific sentence instead.
 */
function ownedTextIn(
    owned: boolean | null,
    source: ProgressSource | null | undefined,
    language: string | null | undefined,
): string | null {
    if (owned === true) {
        return null;
    }
    const ru = isRussianLanguage(language);
    if (owned === null || owned === undefined) {
        return ru
            ? "Плагин не смог проверить библиотеку Steam (возможно, она приватная), поэтому владение и личный прогресс неизвестны."
            : "The plugin could not check your Steam library (it may be private), so ownership and personal progress are unknown.";
    }
    if (source === "plugin") {
        return ru
            ? "Игры нет в вашей библиотеке Steam — прогресса Steam для неё нет. Показанный прогресс взят из копии плагина."
            : "Not in your Steam library — Steam has no progress for this game. The progress shown here comes from the plugin's own copy.";
    }
    if (source === "emulator") {
        return ru
            ? "Игры нет в вашей библиотеке Steam — прогресса Steam для неё нет. Показанный прогресс получен из локального хранилища."
            : "Not in your Steam library — Steam has no progress for this game. The progress shown here comes from a local store.";
    }
    return ru
        ? "Этой игры нет в вашей библиотеке Steam. Список достижений доступен, но прогресса для этого аккаунта нет."
        : "This game is not in your Steam library. The achievement list is still available, but this account has no progress for it.";
}

/** data_restore answers with a short code; the UI explains it instead of echoing it. */
function restoreFailureText(reason: string, language: string | null | undefined): string {
    const ru = isRussianLanguage(language);
    const key = (reason || "").trim().toLowerCase();
    if (key === "no-copy") {
        return ru ? "У плагина нет копии для этой игры." : "The plugin has no copy for this game.";
    }
    if (key === "not-goldberg") {
        return ru
            ? "Игра работает не через Goldberg, поэтому восстанавливать некуда."
            : "This game does not run through Goldberg, so there is nothing to restore into.";
    }
    if (key === "write-failed") {
        return ru ? "Не удалось записать файл достижений Goldberg." : "The Goldberg achievement file could not be written.";
    }
    return ru ? "Не удалось восстановить прогресс." : "The progress could not be restored.";
}

/**
 * The bulk run's live line. A run that has not counted anything yet has no
 * useful "0 of 0", so the verb alone is shown instead.
 */
export function bulkOverlayProgressText(
    action: BulkOverlayAction,
    done: number,
    total: number,
    language: string | null | undefined,
): string {
    const ru = isRussianLanguage(language);
    const verb = ru ? (action === "remove" ? "Удаление" : "Установка") : (action === "remove" ? "Removing" : "Installing");
    const count = Number.isFinite(total) && total > 0 ? Math.trunc(total) : 0;
    if (count === 0) {
        return verb + "…";
    }
    const at = Number.isFinite(done) ? Math.max(0, Math.min(Math.trunc(done), count)) : 0;
    return ru
        ? verb + ": " + String(at) + " из " + String(count) + "…"
        : verb + " " + String(at) + " of " + String(count) + "…";
}

/**
 * The bulk run's closing line: how many games were reached, skipped and refused,
 * plus the first refused names so the player knows where to look.
 */
export function bulkOverlaySummaryText(
    action: BulkOverlayAction,
    done: number,
    skipped: number,
    failed: number,
    names: string[],
    language: string | null | undefined,
): string {
    const ru = isRussianLanguage(language);
    const count = (value: number): number => (Number.isFinite(value) ? Math.max(0, Math.trunc(value)) : 0);
    const ok = count(done);
    const skip = count(skipped);
    const bad = count(failed);
    const first = (Array.isArray(names) ? names : []).filter((name) => typeof name === "string" && name.length > 0);
    const suffix = bad > 0 && first.length > 0 ? " (" + first.join(", ") + ")" : "";
    if (ru) {
        return (action === "remove" ? "Удалено: " : "Установлено: ") + String(ok)
            + ", пропущено: " + String(skip) + ", не удалось: " + String(bad) + suffix + ".";
    }
    return String(ok) + (action === "remove" ? " removed, " : " installed, ")
        + String(skip) + " skipped, " + String(bad) + " failed" + suffix + ".";
}

const FAILURE_EN: Record<string, string> = {
    auth: "Steam rejected the API key. Check it in the plugin settings.",
    privacy: "Steam keeps this profile or game private, so it will not share progress.",
    rate: "Steam is rate limiting requests. Wait a minute and try again.",
    server: "Steam is unavailable right now. Try again later.",
    network: "Steam did not answer. Check the connection and try again.",
    parse: "Steam sent an answer the plugin could not read.",
    "no-context": "The Steam account could not be found. Is the client signed in?",
    "invalid-url": "That Steam link is not valid.",
    internal: "Something inside the plugin failed.",
    "not-allowed": "That request is not allowed.",
};

const FAILURE_RU: Record<string, string> = {
    auth: "Steam отклонил ключ API. Проверьте его в настройках плагина.",
    privacy: "Steam считает профиль или игру приватными и не показывает прогресс.",
    rate: "Steam ограничивает частоту запросов. Подождите минуту и попробуйте снова.",
    server: "Steam сейчас недоступен. Попробуйте позже.",
    network: "Steam не ответил. Проверьте подключение и попробуйте снова.",
    parse: "Steam прислал ответ, который плагин не смог прочитать.",
    "no-context": "Не удалось найти аккаунт Steam. Клиент авторизован?",
    "invalid-url": "Ссылка на Steam некорректна.",
    internal: "Внутри плагина произошла ошибка.",
    "not-allowed": "Этот запрос запрещён.",
};

function failureTextIn(failure: FailureLike | null | undefined, language: string | null | undefined): string {
    if (!failure) {
        return "";
    }
    const ru = isRussianLanguage(language);
    const message = typeof failure.message === "string" ? failure.message.trim() : "";
    // A raw Steam answer is the most honest text there is; only wrap the kinds
    // that the plugin itself classified.
    if (failure.kind === "http") {
        return message || (ru ? "Steam отклонил запрос." : "Steam refused the request.");
    }
    const known = (ru ? FAILURE_RU : FAILURE_EN)[failure.kind];
    if (known) {
        return known;
    }
    return message || (ru ? "Запрос к Steam не удался." : "Steam request failed.");
}

// ---------------------------------------------------------------------------
// English table
// ---------------------------------------------------------------------------

const EN: UiStrings = {
    pluginTitle: "Shortcut News",
    settingsIntro: "News and achievements for non-Steam shortcuts. News are public, achievements need a Steam Web API key.",
    footer: "News from the Steam Web API. Achievements need a key; progress is shown only when Steam or a local store actually has it.",
    errorBoundary: "The Shortcut News block failed to render. The Steam page itself is untouched.",

    news: "News",
    updates: "Updates",
    achievements: "Achievements",
    refresh: "Refresh",
    retry: "Retry",
    more: "More",
    less: "Less",
    openPage: "Open page",
    openKeyPage: "Get a key",
    setAppId: "Set AppID",
    clearMatch: "Clear match",
    rescan: "Rescan shortcuts",
    apply: "Apply",
    cancel: "Cancel",
    collapseCard: "Collapse card",
    expandCard: "Expand card",
    openAchievements: "Open achievements",

    loading: "Loading…",
    loadingNews: "Loading news…",
    loadingUpdates: "Loading updates…",
    loadingAchievements: "Loading achievements…",
    checking: "Checking…",
    findingGame: "Finding this game on Steam…",
    noNews: "Steam has no news for this game right now.",
    noUpdates: "No update announcements in the recent news feed. The News tab may still have something.",
    noAchievements: "Steam has no achievements for this game.",
    noKey: "Add a Steam Web API key to see achievements.",
    noKeyShort: "Add a Steam Web API key to see achievements.",
    noKeyLong: "News works without a key. Create a free key at steamcommunity.com/dev/apikey and paste it into Shortcut News settings.",
    noKeyTitle: "Achievements need a Steam Web API key",
    hiddenAchievement: "Hidden achievement",
    achievementsUnavailable: "Achievements could not be loaded.",
    achievementsUnavailableForShortcut: "Achievements could not be loaded for this shortcut.",
    achievementsListFailed: "The achievement list could not be loaded.",
    progressUnavailable: "Steam did not return personal progress for this game.",
    listOnly: "Achievement list only — personal progress is unavailable.",
    listOnlyBadge: "List only",
    localSchemaBadge: "Local schema",
    localSchemaNote: "The list comes from steam_settings\\achievements.json; progress appears after the first unlock.",

    noShortcutsTitle: "No non-Steam shortcuts yet",
    noShortcutsBody: "Add a game through Steam (Games → Add a Non-Steam Game), then come back and rescan the library.",
    libraryUnknownTitle: "Steam's library could not be read yet",
    libraryUnknownBody: "The Steam client may still be starting. Rescan in a moment; nothing is assumed about your library.",
    libraryLoading: "Reading the Steam library…",
    notLinkedToSteam: "not linked to Steam",
    notLinkedTitle: "Not linked to Steam",
    invalidAppId: "That does not look like a Steam AppID or a store link.",
    mappingNoneAuto: "No Steam match yet",
    mappingNoneManual: "Automatic matching is off — set the AppID by hand",
    mappingVerified: " · verified via appdetails",
    mappingUnverified: " · unverified store match",
    setAppIdHint: "AppID or a store link, for example 2054970 or store.steampowered.com/app/2054970",
    noMatchAuto: "Steam search did not find a confident match. Set the AppID by hand.",
    noMatchManual: "Automatic matching is off. Set the AppID by hand.",
    noMatchYetNotice: "No Steam match yet. Set the AppID by hand, or enable automatic matching in the settings.",
    noMatchFailedNotice: "This shortcut could not be matched to Steam. Set the AppID by hand.",
    matchClearedNotice: "Match cleared. Automatic matching can run again on the next refresh.",
    rescanEmpty: "No non-Steam shortcuts found yet. Add one through Steam, then rescan.",
    achievementsLoadFailedNotice: "Achievements could not be loaded. Try again.",
    achievementsNeedMatch: "Set a Steam match for this shortcut first, then achievements can load.",
    noMatchNewsEmpty: "No Steam match yet. Set the AppID to load news.",
    refreshedNotice: "Caches cleared; fetching fresh answers.",
    refreshFailedNotice: "Could not clear the cache, so this may be a cached answer.",

    cardNewsTitle: (name) => "News: " + name,
    cardNoMatchTitle: (name) => "No Steam match: " + name,
    mappingSummary: (name, steamAppId) => "Steam: " + name + " (AppID " + String(steamAppId) + ")",
    manualVerifyFailed: (steamAppId, reason) =>
        "Could not verify AppID " + String(steamAppId) + " with Steam (" + reason + "). Saved as a manual match.",
    manualGated: (steamAppId) =>
        "Steam did not confirm AppID " + String(steamAppId) + " (age or region gate). Saved as a manual match.",
    manualNotGame: (steamAppId, type) =>
        "AppID " + String(steamAppId) + " is a " + (type || "non-game entry") + ", not a game.",
    manualMatched: (name) => "Matched to " + name + ".",
    rescanFound: (count) =>
        "Found " + String(count) + " " + plural(count, "english", "non-Steam shortcut", "non-Steam shortcuts", "non-Steam shortcuts") + ".",
    remainingAchievements: (count) =>
        "and " + String(count) + " more " + plural(count, "english", "achievement", "achievements", "achievements"),

    title: "ACHIEVEMENTS",
    toastUnlocked: "ACHIEVEMENT UNLOCKED",
    toastQueued: (count) =>
        String(count) + (count === 1 ? " more notification waiting" : " more notifications waiting"),
    unlocked: (unlockedCount, total, percent) =>
        "You have " + String(unlockedCount) + " of " + String(total) + " (" + String(percent) + "%)",
    allUnlocked: (total) => "All " + String(total) + " achievements unlocked",
    rare: (count) => "Rare: " + String(count),
    locked: "Locked achievements",
    viewAll: "My achievements",
    local: (source) => localStoreText(source, "english"),
    error: "Achievements could not be loaded.",
    ofPlayers: (percent) => {
        const value = formatPercentValue(percent);
        return value ? value + " of players" : "";
    },
    unlockedOn: (date) => "Unlocked " + date,
    otherStores: (names) => (names.length > 0 ? "Other stores with data: " + names.join(", ") + "." : ""),
    progressFromEmulator: (source) =>
        "Progress comes from " + sourceLabelIn(source, "english") + " and is read-only. It is not Steam progress.",
    progressReadFromEmulator: (source) =>
        "Progress was read from " + sourceLabelIn(source, "english") + " and is read-only. It is not Steam progress.",

    achievementsFilterLabel: "Filter",
    achievementsSortLabel: "Sort",
    achievementsFilterAll: "All achievements",
    achievementsFilterEarned: "Earned",
    achievementsFilterLocked: "Not earned",
    achievementsFilterRare: "Rare",
    achievementsFilterCommon: "Common",
    achievementsSortDefault: "Default",
    achievementsSortRarity: "By rarity",
    achievementsSortUnlocked: "By unlock date",
    achievementsSortName: "By name",
    achievementsSearchPlaceholder: "Search…",
    achievementsSearchLabel: "Search achievements",
    achievementsNoMatch: "Nothing matches. Change the filter or the search.",
    achievementsResetFilters: "Reset filters",
    achievementsRareBadge: "Rare",
    achievementsShowLess: "Show less",
    achievementsGroupEarned: (count) => "Earned achievements (" + String(count) + ")",
    achievementsGroupLocked: (count) => "Locked achievements (" + String(count) + ")",
    achievementsGroupAll: (count) => "All achievements (" + String(count) + ")",
    achievementsShowAll: (count) => "Show all (" + String(count) + ")",

    serviceTitle: "Service",
    serviceExpand: "Show service",
    serviceCollapse: "Hide service",
    serviceActionNeeded: "Action needed",
    pageGamesCount: (count) => "Games (" + String(count) + ")",
    pageSearchGames: "Search games",

    fixTitle: "Achievements are not being recorded",
    fixBody: "The emulator does not know this game's achievement list, so the game cannot unlock them.",
    fixAction: "Fix…",
    fixDecline: "Don't ask again",
    fixConfirmBody: (path, count) =>
        "This creates " + path + " with " + String(count) + " achievements. The AppID, saves and game files stay untouched. Close the game first. Delete the file to undo.",
    fixConfirm: "Create the file",
    fixCancel: "Cancel",
    fixDone: (count) =>
        "Done: wrote " + String(count) + " achievements. Restart the game; progress appears after the first unlock.",
    fixExists: "The achievement file already exists, nothing was changed.",
    fixFailed: "Could not create the achievement file.",
    fixStalePath: "The game path changed — check it again.",
    fixRuneManaged: (emulator) => emulator + " records achievements itself — the panel reads them once the game unlocks one.",
    fixRuneEmpty: (emulator) => emulator + " found no achievements for this game (Count=0), so they will not be recorded. Try a different crack — Goldberg/GSE — or build the config with SteamAutoCrack.",
    fixRuneTry: "Open SteamAutoCrack",
    fixNoEmulator: "This copy has no Steam emulator, so achievements cannot be recorded.",
    fixStoreEmpty: "The emulator is set up, but its store is still empty — start the game and unlock something.",
    overlayTitle: "In-game notifications",
    overlayBody: "In-game achievement notifications are off. Enable the built-in overlay to see unlocks over the game.",
    overlayInstalled: "In-game achievement notifications are on.",
    overlayInstall: "Enable in-game notifications",
    overlayRemove: "Remove",
    overlayTest: "Test",
    overlayHide: "Hide",
    overlayShow: "Show",
    overlayTestSent: "Test notification requested. It appears while the game is running.",
    overlayRegularGse: "The regular Goldberg build cannot load external DLLs, so the in-game overlay cannot start.",
    overlayInstalledBlocked: "The overlay is installed, but this Goldberg build cannot load it.",
    overlayGseHint: "Download the latest official Goldberg build, then copy experimental\\steam_api64.dll over the game's steam_api64.dll (keep a backup) and restart the game.",
    overlayDownloadGse: "Open the official Goldberg page",
    overlayCheckAgain: "Check again",
    overlayRendererLimit: "The in-game renderer uses D3D11 and D3D12; Vulkan games keep the Steam-client toast.",
    overlayFailed: "Could not install the in-game notification overlay.",
    overlayLoaderHint:
        "This emulator cannot load DLLs, so the plugin puts dxgi.dll next to the game and it loads the overlay.",
    overlayLoaderConflict:
        "dxgi.dll already exists in the game folder (ReShade or another mod). Remove or rename it first; the plugin never overwrites it.",
    overlayLoaderNot64: "The overlay is 64-bit only and cannot load into a 32-bit game.",
    overlayLoaderMissing: "The plugin package is missing dxgi.dll; reinstall the plugin.",
    overlayIconsCount: (count, expected) =>
        "Toast icons cached: " + String(count) + (expected > 0 ? " of " + String(expected) : "") + ".",
    overlaySavesFound: (source, files) =>
        source + " saves found: " + String(files) + " file(s). The game does not see them after switching to Goldberg.",
    overlaySavesCopy: "Copy saves",
    overlaySavesCopied: (count) =>
        "Copied " + String(count) + " file(s). Start the game and check the save slots.",
    overlaySavesDismiss: "Not now",
    overlaySavesFailed: "Could not copy the saves.",
    overlayAchievementsFound: (source, count) =>
        source + " achievements found: " + String(count) + ". Goldberg would show them as locked.",
    overlayAchievementsCopy: "Migrate achievements",
    overlayAchievementsCopied: (count) =>
        "Migrated " + String(count) + " achievement(s). The game reads them on the next launch.",
    overlayAchievementsFailed: "Could not migrate the achievements.",

    apiKeyLabel: "Steam Web API key",
    apiKeyDescription: "Only needed for achievements. News works without it. Create a free key at steamcommunity.com/dev/apikey.",
    apiKeyStorage: "The key is stored unencrypted in the Steam client's local storage and is only sent to api.steampowered.com.",
    saveAndTest: "Save & test",
    testing: "Testing…",
    pasteKeyFirst: "Paste a Steam Web API key first. News works without one.",
    checkingKey: "Checking the key against your Steam library…",
    keyWorks: (games) => "Key works — " + String(games) + " " + plural(games, "english", "game", "games", "games") + " visible.",
    libraryUnavailable: "Steam did not return your library. Try again later.",
    libraryPrivate: "Steam did not share your library. Check the profile privacy settings and try again.",
    languageLabel: "Language",
    languageDescription: "Used for news, achievement text and the store search when matching names. Defaults to the Steam client language.",
    useClientLanguage: "Use client language",
    clientReports: (language) => "Client reports: " + language,
    autoResolveLabel: "Find games on Steam automatically",
    autoResolveDescription: "Shortcut names are searched on the Steam store and checked against appdetails. You can always correct the match per game.",
    hiddenLabel: "Reveal hidden achievements",
    hiddenDescription: "Show the description of secret achievements even before they are unlocked.",
    emulatorLabel: "Read local emulator progress",
    emulatorDescription: "Read-only progress from Steam API emulators (GSE, Goldberg, RUNE, CODEX, OnlineFix). Works only for games run through such an emulator, and needs a Steam match plus an API key because names and icons come from Steam. Nothing is ever written to those files.",
    toastsLabel: "Achievement toasts",
    toastsDescription: "Show a Steam-style toast when a watched local emulator store earns an achievement while the shortcut page is open.",
    toastPreviewLabel: "Toast preview",
    toastPreviewDescription: "Show a sample toast to check the look without waiting for an unlock.",
    showTestToast: "Show test toast",
    testAchievement: "Test achievement",
    openNewsPage: "Open news page",
    clearCache: "Clear cache",
    cacheCleared: "Cache cleared. The owned-games cache was reset too.",
    cacheBackendDown: "Local caches were reset, but the plugin backend did not answer.",
    resetMatches: "Reset game matches",
    confirmResetMatches: "Confirm reset matches",
    matchesReset: "Game matches reset. News will be matched again on the next visit.",
    resetEmulatorFixes: "Reset emulator fixes",
    emulatorFixesCleared: "Emulator fix decisions cleared. The panel will ask again on the next game page.",
    resetSettings: "Reset settings",
    confirmResetSettings: "Confirm reset settings",
    settingsReset: "Settings restored to defaults.",
    configSaveFailed: "This setting could not be saved. Steam's local storage refused the write.",

    soundLabel: "Sound in the Steam window",
    soundDescription: "Play a sound when an achievement toast appears. Pick a WAV from the plugin's sounds folder; the overlay plays the same file inside the game.",
    soundLibrary: "Notification sound",
    soundListEmpty: "No WAV files in the folder yet. Drop a .wav there and refresh the list.",
    soundRefresh: "Refresh list",
    soundPlay: "Play",
    soundReset: "Restore default",
    soundResetDone: "Default sound restored.",
    soundSelectFailed: "The sound could not be selected.",
    soundNotFound: "That sound is no longer in the folder.",
    soundDefaultPreset: "built-in",
    soundNoAppData: "The plugin data folder is unavailable, so the sounds cannot be read.",
    soundUnavailable: "The plugin backend did not answer.",
    soundLoadFailed: "The sound list could not be read.",
    dataLabel: "Plugin data",
    dataDescription: "The plugin keeps its own copies of achievement progress and the files it installed here. Clearing them never touches the emulator stores or the game folders.",
    dataEmpty: "The plugin has no copies yet.",
    dataClear: "Clear copies",
    dataConfirmClear: "Confirm clearing",
    dataClearFailed: "The copies could not be cleared.",
    dataRestore: (emulator) => "Restore to " + emulator,
    dataRestoreHint: (emulator) =>
        "This progress is the plugin's own copy. Restoring writes it back to the " +
        emulator +
        " achievement store; the old file is backed up first.",
    pluginCopyBadge: "plugin copy",

    bulkOverlayLabel: "Overlay in every game",
    bulkOverlayDescription: "Install or remove the in-game overlay for every shortcut at once. Removing keeps the downloaded achievement icons, so a reinstall does not download them again.",
    bulkOverlayInstall: "Install in every game",
    bulkOverlayRemove: "Remove from every game",
    bulkOverlayConfirmRemove: "Confirm removal",
    bulkOverlayNoLibrary: "The shortcut library is not ready yet, so the bulk actions are disabled.",

    updatesSourceSteamDb: "Source: SteamDB",
    updatesSourceSteam: "Source: Steam news",
    updatesBadge: "new build",
    versionLabel: "Your version",
    versionNotSet: "not set",
    versionEdit: "change",
    versionSave: "Save version",
    versionLatestUnknown: "Latest build: unknown",
    versionManualNote: "Automatic build checks need a Steam match for this shortcut.",
    versionCurrent: "You are on the latest known build.",
    versionSaved: "Version saved.",
    versionSaveFailed: "The version could not be saved.",
    versionNoData: "SteamDB did not answer, so the list below is the Steam news feed.",
    patchNotesEmpty: "SteamDB has no patch notes for this game yet.",

    failureText: (failure) => failureTextIn(failure, "english"),
    ownedText: (owned, source) => ownedTextIn(owned, source, "english"),
    progressSummary: (source, unlockedCount, total) => progressSummaryIn(source, unlockedCount, total, "english"),
    sourceLabel: (source) => sourceLabelIn(source, "english"),
    emulatorBadgeText: (source) => localStoreText(source, "english"),
    date: (unixSeconds) => localizedDate(unixSeconds, "english"),
    dateTime: (unixSeconds) => localizedUnlockTime(unixSeconds, "english"),
    plural: (count, one, few, many) => plural(count, "english", one, few, many),
    soundFolder: (dir) => "Folder: " + dir,
    soundSelected: (name) => "Selected: " + name,
    dataRoot: (path) => "Folder: " + path,
    dataTotal: (size, games) =>
        "Total: " + size + " in " + String(games) + " " + plural(games, "english", "game", "games", "games"),
    dataCleared: (removed, size) =>
        "Removed " + String(removed) + " " + plural(removed, "english", "copy", "copies", "copies") + " (" + size + ").",
    dataRestored: (entries) =>
        "Restored " + String(entries) + " " + plural(entries, "english", "achievement", "achievements", "achievements") + " to Goldberg.",
    dataRestoreFailed: (reason) => restoreFailureText(reason, "english"),
    pluginCopyUpdated: (date) => "saved " + date,
    bytes: (size) => formatBytes(size, "english"),
    versionLatest: (buildId, date) => "Latest: build " + buildId + (date ? " · " + date : ""),
    versionUpdateBanner: (buildId) => "Update available: build " + buildId,
    updateToastTitle: (gameName) => gameName + ": an update is available",
    updateToastBuild: (buildId) => "New build " + buildId,
    bulkOverlayProgress: (action, done, total) => bulkOverlayProgressText(action, done, total, "english"),
    bulkOverlaySummary: (action, done, skipped, failed, names) =>
        bulkOverlaySummaryText(action, done, skipped, failed, names, "english"),

    newsUnread: "New",
    newsUnreadBadge: "There is unread news",
    manualConfirmTitle: "Is this your game?",
    manualConfirmBody: (name, steamAppId) => (name ? "Matched: " + name : "AppID " + String(steamAppId)) + " · AppID " + String(steamAppId),
    manualConfirmHint: "Check the name and the header image before saving.",
    manualConfirmYes: "That is my game",
    manualConfirmNo: "That is not my game",
    shelfTitle: "Latest news",
    shelfOpenPage: "Open the plugin page",

    newsLabel: "NEWS",
    updateLabel: "SMALL UPDATE OR CHANGELOG",
    updateBuild: (buildId) => "Build " + buildId,
    dateGroup: (unixSeconds) => dateGroupIn(unixSeconds, "english"),
};

// ---------------------------------------------------------------------------
// Russian table
// ---------------------------------------------------------------------------

const RU: UiStrings = {
    pluginTitle: "Shortcut News",
    settingsIntro: "Новости и достижения для ярлыков не из Steam. Новости доступны всем, для достижений нужен ключ Steam Web API.",
    footer: "Новости приходят из Steam Web API. Для достижений нужен ключ; прогресс показывается только если он действительно есть в Steam или локальном хранилище.",
    errorBoundary: "Блок Shortcut News не смог отрисоваться. Сама страница Steam не затронута.",

    news: "Новости",
    updates: "Обновления",
    achievements: "Достижения",
    refresh: "Обновить",
    retry: "Повторить",
    more: "Ещё",
    less: "Свернуть",
    openPage: "Открыть страницу",
    openKeyPage: "Получить ключ",
    setAppId: "Указать AppID",
    clearMatch: "Сбросить совпадение",
    rescan: "Обновить ярлыки",
    apply: "Применить",
    cancel: "Отмена",
    collapseCard: "Свернуть карточку",
    expandCard: "Развернуть карточку",
    openAchievements: "Открыть достижения",

    loading: "Загрузка…",
    loadingNews: "Загружаем новости…",
    loadingUpdates: "Загружаем обновления…",
    loadingAchievements: "Загрузка достижений…",
    checking: "Проверяем…",
    findingGame: "Ищем игру в Steam…",
    noNews: "У Steam сейчас нет новостей для этой игры.",
    noUpdates: "В свежей ленте нет объявлений об обновлениях. Возможно, что-то есть во вкладке «Новости».",
    noAchievements: "У Steam нет достижений для этой игры.",
    noKey: "Добавьте ключ Steam Web API, чтобы увидеть достижения.",
    noKeyShort: "Добавьте ключ Steam Web API, чтобы увидеть достижения.",
    noKeyLong: "Новости работают без ключа. Бесплатный ключ можно создать на steamcommunity.com/dev/apikey и вставить в настройках Shortcut News.",
    noKeyTitle: "Для достижений нужен ключ Steam Web API",
    hiddenAchievement: "Скрытое достижение",
    achievementsUnavailable: "Не удалось загрузить достижения.",
    achievementsUnavailableForShortcut: "Не удалось загрузить достижения для этого ярлыка.",
    achievementsListFailed: "Не удалось загрузить список достижений.",
    progressUnavailable: "Steam не вернул личный прогресс для этой игры.",
    listOnly: "Только список достижений; личный прогресс недоступен.",
    listOnlyBadge: "Только список",
    localSchemaBadge: "Локальная схема",
    localSchemaNote: "Список взят из steam_settings\\achievements.json; прогресс появится после первого достижения.",

    noShortcutsTitle: "Не-Steam ярлыков пока нет",
    noShortcutsBody: "Добавьте игру в Steam (Игры → Добавить игру, не из Steam), затем вернитесь и обновите список ярлыков.",
    libraryUnknownTitle: "Библиотеку Steam пока не удалось прочитать",
    libraryUnknownBody: "Клиент Steam мог ещё не загрузиться. Нажмите «Обновить ярлыки» чуть позже; о вашей библиотеке ничего не предполагается.",
    libraryLoading: "Читаем библиотеку Steam…",
    notLinkedToSteam: "не связано со Steam",
    notLinkedTitle: "Не связано со Steam",
    invalidAppId: "Это не похоже на AppID Steam или ссылку на магазин.",
    mappingNoneAuto: "Совпадение со Steam ещё не найдено",
    mappingNoneManual: "Автоматический поиск выключен — укажите AppID вручную",
    mappingVerified: " · проверено через appdetails",
    mappingUnverified: " · непроверенное совпадение из магазина",
    setAppIdHint: "AppID или ссылка на магазин, например 2054970 или store.steampowered.com/app/2054970",
    noMatchAuto: "Поиск в Steam не нашёл уверенного совпадения. Укажите AppID вручную.",
    noMatchManual: "Автоматический поиск выключен. Укажите AppID вручную.",
    noMatchYetNotice: "Совпадение со Steam ещё не найдено. Укажите AppID вручную или включите автоматический поиск в настройках.",
    noMatchFailedNotice: "Не удалось сопоставить этот ярлык со Steam. Укажите AppID вручную.",
    matchClearedNotice: "Совпадение сброшено. При следующем обновлении автоматический поиск сможет запуститься снова.",
    rescanEmpty: "Не-Steam ярлыки не найдены. Добавьте игру через Steam и обновите список.",
    achievementsLoadFailedNotice: "Не удалось загрузить достижения. Попробуйте ещё раз.",
    achievementsNeedMatch: "Сначала укажите совпадение со Steam для этого ярлыка — тогда достижения смогут загрузиться.",
    noMatchNewsEmpty: "Совпадения со Steam пока нет. Укажите AppID, чтобы загрузить новости.",
    refreshedNotice: "Кэш очищен, данные запрашиваются заново.",
    refreshFailedNotice: "Не удалось очистить кэш — возможно, показан сохранённый ответ.",

    cardNewsTitle: (name) => "Новости: " + name,
    cardNoMatchTitle: (name) => "Нет совпадения со Steam: " + name,
    mappingSummary: (name, steamAppId) => "Steam: " + name + " (AppID " + String(steamAppId) + ")",
    manualVerifyFailed: (steamAppId, reason) =>
        "Не удалось проверить AppID " + String(steamAppId) + " через Steam (" + reason + "). Сохранено как ручное совпадение.",
    manualGated: (steamAppId) =>
        "Steam не подтвердил AppID " + String(steamAppId) + " (возрастное или региональное ограничение). Сохранено как ручное совпадение.",
    manualNotGame: (steamAppId, type) =>
        "AppID " + String(steamAppId) + " — это " + (type || "неигровой элемент") + ", а не игра.",
    manualMatched: (name) => "Сопоставлено с " + name + ".",
    rescanFound: (count) => "Найдено ярлыков: " + String(count) + ".",
    remainingAchievements: (count) =>
        "и ещё " + String(count) + " " + plural(count, "russian", "достижение", "достижения", "достижений"),

    title: "ДОСТИЖЕНИЯ",
    toastUnlocked: "ДОСТИЖЕНИЕ ПОЛУЧЕНО",
    toastQueued: (count) => "Ещё в очереди: " + String(count),
    unlocked: (unlockedCount, total, percent) =>
        "Вы получили " + String(unlockedCount) + " из " + String(total) + " (" + String(percent) + "%)",
    allUnlocked: (total) => "Все достижения получены (" + String(total) + ")",
    rare: (count) => "Редких: " + String(count),
    locked: "Не полученные достижения",
    viewAll: "Мои достижения",
    local: (source) => localStoreText(source, "russian"),
    error: "Не удалось загрузить достижения.",
    ofPlayers: (percent) => {
        const value = formatPercentValue(percent);
        return value ? value + " игроков" : "";
    },
    unlockedOn: (date) => "Получено " + date,
    otherStores: (names) => (names.length > 0 ? "Другие хранилища с данными: " + names.join(", ") + "." : ""),
    progressFromEmulator: (source) =>
        "Прогресс пришёл из " + sourceLabelIn(source, "russian") + "; он только для чтения и не является прогрессом Steam.",
    progressReadFromEmulator: (source) =>
        "Прогресс прочитан из " + sourceLabelIn(source, "russian") + "; он только для чтения и не является прогрессом Steam.",

    achievementsFilterLabel: "Фильтр",
    achievementsSortLabel: "Сортировка",
    achievementsFilterAll: "Все достижения",
    achievementsFilterEarned: "Полученные",
    achievementsFilterLocked: "Не полученные",
    achievementsFilterRare: "Редкие",
    achievementsFilterCommon: "Обычные",
    achievementsSortDefault: "По умолчанию",
    achievementsSortRarity: "По редкости",
    achievementsSortUnlocked: "По дате получения",
    achievementsSortName: "По названию",
    achievementsSearchPlaceholder: "Поиск…",
    achievementsSearchLabel: "Поиск по достижениям",
    achievementsNoMatch: "Ничего не найдено. Измените фильтр или запрос.",
    achievementsResetFilters: "Сбросить фильтры",
    achievementsRareBadge: "Редкое",
    achievementsShowLess: "Свернуть",
    achievementsGroupEarned: (count) => "Полученные достижения (" + String(count) + ")",
    achievementsGroupLocked: (count) => "Не полученные достижения (" + String(count) + ")",
    achievementsGroupAll: (count) => "Все достижения (" + String(count) + ")",
    achievementsShowAll: (count) => "Показать все (" + String(count) + ")",

    serviceTitle: "Служебное",
    serviceExpand: "Показать служебное",
    serviceCollapse: "Скрыть служебное",
    serviceActionNeeded: "Есть действие",
    pageGamesCount: (count) => "Игры (" + String(count) + ")",
    pageSearchGames: "Поиск по играм",

    fixTitle: "Достижения не записываются",
    fixBody: "Эмулятор не знает список достижений этой игры, поэтому игра не может их разблокировать.",
    fixAction: "Исправить…",
    fixDecline: "Не предлагать",
    fixConfirmBody: (path, count) =>
        "Будет создан файл " + path + " со списком достижений (" + String(count) + "). AppID, сейвы и файлы игры не изменяются. Игру лучше закрыть. Удаление файла отменяет изменение.",
    fixConfirm: "Создать файл",
    fixCancel: "Отмена",
    fixDone: (count) => "Готово: записано " + String(count) + " достижений. Перезапусти игру — прогресс появится после первого анлока.",
    fixExists: "Файл достижений уже есть, ничего не изменено.",
    fixFailed: "Не удалось создать файл достижений.",
    fixStalePath: "Путь к игре изменился — проверьте его ещё раз.",
    fixRuneManaged: (emulator) => emulator + " записывает достижения сам — панель прочитает их, когда игра выдаст первое.",
    fixRuneEmpty: (emulator) => emulator + " не нашёл достижения этой игры (Count=0), поэтому они не будут записываться. Попробуйте другой кряк — Goldberg/GSE — или соберите конфиг через SteamAutoCrack.",
    fixRuneTry: "Открыть SteamAutoCrack",
    fixNoEmulator: "В этой сборке нет Steam-эмулятора, поэтому достижения не записываются.",
    fixStoreEmpty: "Эмулятор настроен, но его хранилище пока пустое — запустите игру и получите достижение.",
    overlayTitle: "Уведомления в игре",
    overlayBody: "Уведомления о достижениях в игре выключены. Включите встроенный оверлей, чтобы видеть анлоки поверх игры.",
    overlayInstalled: "Уведомления о достижениях в игре включены.",
    overlayInstall: "Включить уведомления в игре",
    overlayRemove: "Удалить",
    overlayTest: "Проверить",
    overlayHide: "Скрыть",
    overlayShow: "Показать",
    overlayTestSent: "Тестовое уведомление запрошено. Оно появится, пока игра запущена.",
    overlayRegularGse: "Обычная сборка Goldberg не умеет загружать внешние DLL, поэтому оверлей в игре не запускается.",
    overlayInstalledBlocked: "Оверлей установлен, но эта сборка Goldberg не может его загрузить.",
    overlayGseHint: "Скачайте свежую официальную сборку Goldberg и замените steam_api64.dll игры на experimental\\steam_api64.dll из архива (оригинал сохраните), затем перезапустите игру.",
    overlayDownloadGse: "Открыть официальную страницу Goldberg",
    overlayCheckAgain: "Проверить снова",
    overlayRendererLimit: "Оверлей в игре работает через D3D11 и D3D12; в Vulkan-играх остаётся тост в клиенте Steam.",
    overlayFailed: "Не удалось установить оверлей уведомлений.",
    overlayLoaderHint:
        "Этот эмулятор не умеет загружать DLL, поэтому плагин кладёт рядом с игрой dxgi.dll, и тот загружает оверлей.",
    overlayLoaderConflict:
        "В папке игры уже есть dxgi.dll (ReShade или другой мод). Удалите или переименуйте его: плагин никогда не перезаписывает чужой файл.",
    overlayLoaderNot64: "Оверлей 64-битный и не загрузится в 32-битную игру.",
    overlayLoaderMissing: "В пакете плагина нет dxgi.dll — переустановите плагин.",
    overlayIconsCount: (count, expected) =>
        "Иконок для уведомлений сохранено: " + String(count) + (expected > 0 ? " из " + String(expected) : "") + ".",
    overlaySavesFound: (source, files) =>
        "Найдены сохранения " + source + ": " + String(files) + " файл(ов). После перехода на Goldberg игра их не видит.",
    overlaySavesCopy: "Скопировать сохранения",
    overlaySavesCopied: (count) =>
        "Скопировано файлов: " + String(count) + ". Запустите игру и проверьте слоты.",
    overlaySavesDismiss: "Не сейчас",
    overlaySavesFailed: "Не удалось скопировать сохранения.",
    overlayAchievementsFound: (source, count) =>
        "Найдены достижения " + source + ": " + String(count) + ". В Goldberg они числятся закрытыми.",
    overlayAchievementsCopy: "Перенести достижения",
    overlayAchievementsCopied: (count) =>
        "Перенесено достижений: " + String(count) + ". Игра прочитает их при следующем запуске.",
    overlayAchievementsFailed: "Не удалось перенести достижения.",

    apiKeyLabel: "Ключ Steam Web API",
    apiKeyDescription: "Нужен только для достижений. Новости работают и без него. Бесплатный ключ можно создать на steamcommunity.com/dev/apikey.",
    apiKeyStorage: "Ключ хранится в локальном хранилище клиента Steam без шифрования и отправляется только на api.steampowered.com.",
    saveAndTest: "Сохранить и проверить",
    testing: "Проверяем…",
    pasteKeyFirst: "Сначала вставьте ключ Steam Web API. Новости работают и без него.",
    checkingKey: "Проверяем ключ по вашей библиотеке Steam…",
    keyWorks: (games) => "Ключ работает — " + String(games) + " " + plural(games, "russian", "игра", "игры", "игр") + " в библиотеке.",
    libraryUnavailable: "Steam не вернул вашу библиотеку. Попробуйте позже.",
    libraryPrivate: "Steam не показал вашу библиотеку. Проверьте настройки приватности профиля и попробуйте снова.",
    languageLabel: "Язык",
    languageDescription: "Используется для новостей, текста достижений и поиска в магазине при сопоставлении названий. По умолчанию — язык клиента Steam.",
    useClientLanguage: "Взять язык клиента",
    clientReports: (language) => "Клиент сообщает: " + language,
    autoResolveLabel: "Искать игры в Steam автоматически",
    autoResolveDescription: "Названия ярлыков ищутся в магазине Steam и проверяются через appdetails. Совпадение всегда можно исправить для отдельной игры.",
    hiddenLabel: "Показывать скрытые достижения",
    hiddenDescription: "Показывать описание секретных достижений ещё до их получения.",
    emulatorLabel: "Читать локальный прогресс эмуляторов",
    emulatorDescription: "Прогресс только для чтения из эмуляторов Steam API (GSE, Goldberg, RUNE, CODEX, OnlineFix). Работает только для игр, запущенных через такой эмулятор, и требует совпадения со Steam и ключа API, потому что названия и значки берутся из Steam. В эти файлы ничего не записывается.",
    toastsLabel: "Уведомления о достижениях",
    toastsDescription: "Показывать уведомление в стиле Steam, когда отслеживаемое локальное хранилище эмулятора получает достижение, пока открыта страница ярлыка.",
    toastPreviewLabel: "Предпросмотр уведомления",
    toastPreviewDescription: "Показать пример уведомления, чтобы проверить вид, не дожидаясь получения достижения.",
    showTestToast: "Показать тестовое уведомление",
    testAchievement: "Тестовое достижение",
    openNewsPage: "Открыть страницу новостей",
    clearCache: "Очистить кэш",
    cacheCleared: "Кэш очищен. Кэш библиотеки тоже сброшен.",
    cacheBackendDown: "Локальные кэши сброшены, но бэкенд плагина не ответил.",
    resetMatches: "Сбросить совпадения игр",
    confirmResetMatches: "Подтвердить сброс совпадений",
    matchesReset: "Совпадения игр сброшены. Новости будут сопоставлены заново при следующем открытии.",
    resetEmulatorFixes: "Сбросить решения по эмуляторам",
    emulatorFixesCleared: "Решения по исправлениям эмуляторов очищены. Панель спросит снова на следующей странице игры.",
    resetSettings: "Сбросить настройки",
    confirmResetSettings: "Подтвердить сброс настроек",
    settingsReset: "Настройки восстановлены по умолчанию.",
    configSaveFailed: "Не удалось сохранить настройку. Локальное хранилище Steam отклонило запись.",

    soundLabel: "Звук в окне Steam",
    soundDescription: "Играть звук при появлении уведомления о достижении. Выберите WAV из папки звуков плагина; оверлей играет тот же файл в игре.",
    soundLibrary: "Звук уведомления",
    soundListEmpty: "В папке пока нет WAV-файлов. Положите туда .wav и обновите список.",
    soundRefresh: "Обновить список",
    soundPlay: "Прослушать",
    soundReset: "Вернуть стандартный",
    soundResetDone: "Стандартный звук восстановлен.",
    soundSelectFailed: "Не удалось выбрать звук.",
    soundNotFound: "Этого звука больше нет в папке.",
    soundDefaultPreset: "встроенный",
    soundNoAppData: "Папка данных плагина недоступна, поэтому звуки не прочитать.",
    soundUnavailable: "Бэкенд плагина не ответил.",
    soundLoadFailed: "Не удалось прочитать список звуков.",
    dataLabel: "Данные плагина",
    dataDescription: "Плагин хранит здесь свои копии прогресса достижений и установленных файлов. Их удаление не затрагивает хранилища эмуляторов и папки игр.",
    dataEmpty: "Копий плагина пока нет.",
    dataClear: "Очистить копии",
    dataConfirmClear: "Подтвердить очистку",
    dataClearFailed: "Не удалось очистить копии.",
    dataRestore: (emulator) => "Восстановить в " + emulator,
    dataRestoreHint: (emulator) =>
        "Это копия плагина. Восстановление запишет прогресс обратно в хранилище достижений " +
        emulator +
        "; старый файл сначала сохраняется в резервную копию.",
    pluginCopyBadge: "копия плагина",

    bulkOverlayLabel: "Оверлей во всех играх",
    bulkOverlayDescription: "Установить или удалить оверлей в игре сразу для всех ярлыков. При удалении скачанные значки достижений сохраняются, поэтому при повторной установке они не скачиваются заново.",
    bulkOverlayInstall: "Установить во все игры",
    bulkOverlayRemove: "Удалить из всех игр",
    bulkOverlayConfirmRemove: "Подтвердить удаление",
    bulkOverlayNoLibrary: "Библиотека ярлыков ещё не готова, поэтому массовые действия недоступны.",

    updatesSourceSteamDb: "Источник: SteamDB",
    updatesSourceSteam: "Источник: новости Steam",
    updatesBadge: "новый билд",
    versionLabel: "Ваша версия",
    versionNotSet: "не указана",
    versionEdit: "изменить",
    versionSave: "Сохранить версию",
    versionLatestUnknown: "Последний билд: неизвестен",
    versionManualNote: "Для авто-проверки билдов нужно совпадение ярлыка со Steam.",
    versionCurrent: "У вас последний известный билд.",
    versionSaved: "Версия сохранена.",
    versionSaveFailed: "Не удалось сохранить версию.",
    versionNoData: "SteamDB не ответил, поэтому список ниже — из новостей Steam.",
    patchNotesEmpty: "У SteamDB пока нет патчей для этой игры.",

    failureText: (failure) => failureTextIn(failure, "russian"),
    ownedText: (owned, source) => ownedTextIn(owned, source, "russian"),
    progressSummary: (source, unlockedCount, total) => progressSummaryIn(source, unlockedCount, total, "russian"),
    sourceLabel: (source) => sourceLabelIn(source, "russian"),
    emulatorBadgeText: (source) => localStoreText(source, "russian"),
    date: (unixSeconds) => localizedDate(unixSeconds, "russian"),
    dateTime: (unixSeconds) => localizedUnlockTime(unixSeconds, "russian"),
    plural: (count, one, few, many) => plural(count, "russian", one, few, many),
    soundFolder: (dir) => "Папка: " + dir,
    soundSelected: (name) => "Выбран: " + name,
    dataRoot: (path) => "Папка: " + path,
    dataTotal: (size, games) =>
        "Всего: " + size + " в " + String(games) + " " + plural(games, "russian", "игре", "играх", "играх"),
    dataCleared: (removed, size) => "Удалено копий: " + String(removed) + " (" + size + ").",
    dataRestored: (entries) => "Восстановлено достижений в Goldberg: " + String(entries) + ".",
    dataRestoreFailed: (reason) => restoreFailureText(reason, "russian"),
    pluginCopyUpdated: (date) => "сохранено " + date,
    bytes: (size) => formatBytes(size, "russian"),
    versionLatest: (buildId, date) => "Последняя: build " + buildId + (date ? " · " + date : ""),
    versionUpdateBanner: (buildId) => "Вышло обновление: build " + buildId,
    updateToastTitle: (gameName) => gameName + ": доступно обновление",
    updateToastBuild: (buildId) => "Новая сборка " + buildId,
    bulkOverlayProgress: (action, done, total) => bulkOverlayProgressText(action, done, total, "russian"),
    bulkOverlaySummary: (action, done, skipped, failed, names) =>
        bulkOverlaySummaryText(action, done, skipped, failed, names, "russian"),

    newsUnread: "Новое",
    newsUnreadBadge: "Есть непрочитанные новости",
    manualConfirmTitle: "Это ваша игра?",
    manualConfirmBody: (name, steamAppId) => (name ? "Найдено: " + name : "AppID " + String(steamAppId)) + " · AppID " + String(steamAppId),
    manualConfirmHint: "Проверьте название и обложку перед сохранением.",
    manualConfirmYes: "Это моя игра",
    manualConfirmNo: "Это не моя игра",
    shelfTitle: "Последние новости",
    shelfOpenPage: "Открыть страницу плагина",

    newsLabel: "НОВОСТЬ",
    updateLabel: "НЕБОЛЬШОЕ ОБНОВЛЕНИЕ ИЛИ СПИСОК ИЗМЕНЕНИЙ",
    updateBuild: (buildId) => "Сборка " + buildId,
    dateGroup: (unixSeconds) => dateGroupIn(unixSeconds, "russian"),
};

// ---------------------------------------------------------------------------
// Public dictionary API
// ---------------------------------------------------------------------------

/**
 * The EN or RU table for a client language (Steam name or ISO code).
 * Tables are module constants, so the same language always returns the same
 * object: React props and useMemo comparisons stay stable without extra hooks.
 */
export function uiStrings(language: string | null | undefined): UiStrings {
    return isRussianLanguage(language) ? RU : EN;
}

// ---------------------------------------------------------------------------
// The panel/toast subset (same tables, stable objects)
// ---------------------------------------------------------------------------

/** Labels the right-column panel, its icon grids and the unlock toast render. */
export type AchievementPanelStrings = {
    title: string;
    toastUnlocked: string;
    unlocked: (unlocked: number, total: number, percent: number) => string;
    allUnlocked: (total: number) => string;
    rare: (count: number) => string;
    locked: string;
    viewAll: string;
    listOnly: string;
    local: (source: string) => string;
    noKey: string;
    noAchievements: string;
    loading: string;
    retry: string;
    hidden: string;
    unlockedOn: (date: string) => string;
    error: string;
    fixTitle: string;
    fixBody: string;
    fixAction: string;
    fixDecline: string;
    fixConfirmBody: (path: string, count: number) => string;
    fixConfirm: string;
    fixCancel: string;
    fixDone: (count: number) => string;
    fixExists: string;
    fixFailed: string;
    fixStalePath: string;
    fixRuneManaged: (emulator: string) => string;
    fixRuneEmpty: (emulator: string) => string;
    fixRuneTry: string;
    fixNoEmulator: string;
    fixStoreEmpty: string;
};

function panelStrings(table: UiStrings): AchievementPanelStrings {
    return {
        title: table.title,
        toastUnlocked: table.toastUnlocked,
        unlocked: table.unlocked,
        allUnlocked: table.allUnlocked,
        rare: table.rare,
        locked: table.locked,
        viewAll: table.viewAll,
        listOnly: table.listOnly,
        local: table.local,
        noKey: table.noKey,
        noAchievements: table.noAchievements,
        loading: table.loadingAchievements,
        retry: table.retry,
        hidden: table.hiddenAchievement,
        unlockedOn: table.unlockedOn,
        error: table.error,
        fixTitle: table.fixTitle,
        fixBody: table.fixBody,
        fixAction: table.fixAction,
        fixDecline: table.fixDecline,
        fixConfirmBody: table.fixConfirmBody,
        fixConfirm: table.fixConfirm,
        fixCancel: table.fixCancel,
        fixDone: table.fixDone,
        fixExists: table.fixExists,
        fixFailed: table.fixFailed,
        fixStalePath: table.fixStalePath,
        fixRuneManaged: table.fixRuneManaged,
        fixRuneEmpty: table.fixRuneEmpty,
        fixRuneTry: table.fixRuneTry,
        fixNoEmulator: table.fixNoEmulator,
        fixStoreEmpty: table.fixStoreEmpty,
    };
}

const PANEL_EN: AchievementPanelStrings = panelStrings(EN);
const PANEL_RU: AchievementPanelStrings = panelStrings(RU);

/** The right-column panel and toast labels; backed by the same EN/RU tables. */
export function achievementPanelStrings(language: string | null | undefined): AchievementPanelStrings {
    return isRussianLanguage(language) ? PANEL_RU : PANEL_EN;
}
