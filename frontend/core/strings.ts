import type { ApiFailure } from "./errors";
import type { ProgressSource } from "./steam";

/** User-facing labels, kept in one place so the card, page and settings agree. */
export const STRINGS = {
    pluginTitle: "Shortcut News",
    news: "News",
    updates: "Updates",
    achievements: "Achievements",
    refresh: "Refresh",
    retry: "Retry",
    more: "More",
    less: "Less",
    setAppId: "Set AppID",
    clearMatch: "Clear match",
    rescan: "Rescan shortcuts",
    openPage: "Open page",
    openKeyPage: "Get a key",
    allNews: "All news and achievements",
    noKeyShort: "Add a Steam Web API key to see achievements.",
    noKeyLong: "News works without a key. Create a free key at steamcommunity.com/dev/apikey and paste it into Shortcut News settings.",
    hiddenAchievement: "Hidden achievement",
    noNews: "Steam has no news for this game right now.",
    noUpdates: "No update announcements in the recent news feed. The News tab may still have something.",
    noAchievements: "Steam has no achievements for this game.",
    unknownGame: "This game is not linked to a Steam page yet.",
};

/** One human sentence for an API failure; null-safe so it can sit directly in JSX. */
export function failureText(failure: ApiFailure | null | undefined): string {
    if (!failure) {
        return "";
    }
    switch (failure.kind) {
        case "auth":
            return "Steam rejected the API key. Check it in the plugin settings.";
        case "privacy":
            return "Steam keeps this profile or game private, so it will not share progress.";
        case "rate":
            return "Steam is rate limiting requests. Wait a minute and try again.";
        case "server":
            return "Steam is unavailable right now. Try again later.";
        case "network":
            return "Steam did not answer. Check the connection and try again.";
        case "no-context":
            return "The Steam account could not be found. Is the client signed in?";
        case "parse":
            return "Steam sent an answer the plugin could not read.";
        case "http":
            return failure.message || "Steam refused the request.";
        default:
            return failure.message || "Steam request failed.";
    }
}

/** owned is tri-state: false = not in the library, null = unknown, true = in the library. */
export function ownedText(owned: boolean | null): string | null {
    if (owned === false) {
        return "This game is not in your Steam library. The achievement list is still available, but this account has no progress for it.";
    }
    if (owned === null) {
        return "The plugin could not check your Steam library (it may be private), so ownership and personal progress are unknown.";
    }
    return null;
}

export function progressSummary(source: ProgressSource | null, unlocked: number, total: number): string {
    if (total <= 0) {
        return "";
    }
    if (source === null) {
        return "Achievement list only — personal progress is unavailable.";
    }
    const suffix = source === "emulator" ? " unlocked locally" : " unlocked";
    return String(unlocked) + " of " + String(total) + suffix;
}

const SOURCE_LABELS: Record<string, string> = {
    gse: "GSE",
    goldberg: "Goldberg",
    rune: "RUNE",
    codex: "CODEX",
    onlinefix: "OnlineFix",
};

export function sourceLabel(source: string): string {
    const key = (source || "").toLowerCase();
    return SOURCE_LABELS[key] ?? (source || "local store");
}

export function emulatorBadgeText(source: string): string {
    return "Local — " + sourceLabel(source) + ", not Steam";
}

export type AchievementPanelStrings = {
    title: string;
    /** Toast caption above an unlocked achievement's name. */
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
    fixNoExe: string;
    overlayOff: string;
    overlayEnable: string;
    overlayConfirmBody: (path: string) => string;
    overlayConfirm: string;
    overlayDone: string;
    overlayFailed: string;
};

const PANEL_EN: AchievementPanelStrings = {
    title: "ACHIEVEMENTS",
    toastUnlocked: "ACHIEVEMENT UNLOCKED",
    unlocked: (unlocked, total, percent) => `You have ${unlocked} of ${total} (${percent}%)`,
    allUnlocked: (total) => `All ${total} achievements unlocked`,
    rare: (count) => `Rare: ${count}`,
    locked: "Locked achievements",
    viewAll: "My achievements",
    listOnly: "Achievement list only — personal progress is unavailable.",
    local: (source) => `Local — ${source}, not Steam`,
    noKey: "Add a Steam Web API key to see achievements.",
    noAchievements: "Steam has no achievements for this game.",
    loading: "Loading achievements…",
    retry: "Retry",
    hidden: "Hidden achievement",
    unlockedOn: (date) => `Unlocked ${date}`,
    error: "Achievements could not be loaded.",
    fixTitle: "Achievements are not being recorded",
    fixBody: "The emulator does not know this game's achievement list, so the game cannot unlock them.",
    fixAction: "Fix…",
    fixDecline: "Don't ask again",
    fixConfirmBody: (path, count) =>
        `This creates ${path} with ${count} achievements. The AppID, saves and game files stay untouched. Close the game first. Delete the file to undo.`,
    fixConfirm: "Create the file",
    fixCancel: "Cancel",
    fixDone: (count) => `Done: wrote ${count} achievements. Restart the game; progress appears after the first unlock.`,
    fixExists: "The achievement file already exists, nothing was changed.",
    fixFailed: "Could not create the achievement file.",
    fixNoExe: "Could not find the game folder for this shortcut.",
    overlayOff: "In-game achievement notifications are off: the emulator overlay is disabled.",
    overlayEnable: "Turn on",
    overlayConfirmBody: (path) =>
        `This enables the emulator's experimental overlay in ${path}: achievement notifications appear over the game. It can conflict with the Steam overlay and may cause problems. Restart the game afterwards. Set the value back to 0 or delete the file to disable.`,
    overlayConfirm: "Enable the overlay",
    overlayDone: "Done. Restart the game; unlock notifications will appear in-game.",
    overlayFailed: "Could not enable the emulator overlay.",
};

const PANEL_RU: AchievementPanelStrings = {
    title: "ДОСТИЖЕНИЯ",
    toastUnlocked: "ДОСТИЖЕНИЕ ПОЛУЧЕНО",
    unlocked: (unlocked, total, percent) => `Вы получили ${unlocked} из ${total} (${percent}%)`,
    allUnlocked: (total) => `Все достижения получены (${total})`,
    rare: (count) => `Редких: ${count}`,
    locked: "Не полученные достижения",
    viewAll: "Мои достижения",
    listOnly: "Список достижений; личный прогресс недоступен.",
    local: (source) => `Локально: ${source}, не Steam`,
    noKey: "Добавьте ключ Steam Web API, чтобы увидеть достижения.",
    noAchievements: "У Steam нет достижений для этой игры.",
    loading: "Загрузка достижений…",
    retry: "Повторить",
    hidden: "Скрытое достижение",
    unlockedOn: (date) => `Получено ${date}`,
    error: "Не удалось загрузить достижения.",
    fixTitle: "Достижения не записываются",
    fixBody: "Эмулятор не знает список достижений этой игры, поэтому игра не может их разблокировать.",
    fixAction: "Исправить…",
    fixDecline: "Не предлагать",
    fixConfirmBody: (path, count) =>
        `Будет создан файл ${path} со списком достижений (${count}). AppID, сейвы и файлы игры не изменяются. Игру лучше закрыть. Удаление файла отменяет изменение.`,
    fixConfirm: "Создать файл",
    fixCancel: "Отмена",
    fixDone: (count) => `Готово: записано ${count} достижений. Перезапусти игру — прогресс появится после первого анлока.`,
    fixExists: "Файл достижений уже есть, ничего не изменено.",
    fixFailed: "Не удалось создать файл достижений.",
    fixNoExe: "Не удалось определить папку игры для этого ярлыка.",
    overlayOff: "Уведомления в игре выключены: оверлей эмулятора не включён.",
    overlayEnable: "Включить",
    overlayConfirmBody: (path) =>
        `Будет включён экспериментальный оверлей эмулятора в ${path}: уведомления о достижениях появятся поверх игры. Он может конфликтовать с оверлеем Steam и в редких случаях вызывать сбои. После включения перезапусти игру. Чтобы отключить, верни значение 0 или удали файл.`,
    overlayConfirm: "Включить оверлей",
    overlayDone: "Готово. Перезапусти игру — уведомления будут появляться в игре.",
    overlayFailed: "Не удалось включить оверлей эмулятора.",
};

/** Panel labels follow the Steam client language; the rest of the plugin stays English for now. */
export function achievementPanelStrings(language: string | null | undefined): AchievementPanelStrings {
    const value = (language || "").toLowerCase();
    return value.startsWith("russian") || value.startsWith("ru") ? PANEL_RU : PANEL_EN;
}
