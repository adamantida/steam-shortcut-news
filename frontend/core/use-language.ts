/**
 * React bindings for the client language.
 *
 * Steam's language call is asynchronous. detectLanguageAsync() is cached in a
 * module-level promise, so any number of mounted views share one request, and
 * every hook keeps a stable string state (never undefined) for React 16.
 */
import { useEffect, useState } from "react";
import { detectLanguage, detectLanguageAsync } from "./store";
import { achievementPanelStrings, uiStrings, type AchievementPanelStrings, type UiStrings } from "./strings";

let languagePromise: Promise<string> | null = null;

/** One shared detectLanguageAsync() request with a synchronous fallback. */
function loadClientLanguageOnce(): Promise<string> {
    if (!languagePromise) {
        languagePromise = detectLanguageAsync()
            .then((value) => (typeof value === "string" && value.trim() ? value : detectLanguage()))
            .catch(() => detectLanguage());
    }
    return languagePromise;
}

/**
 * Forget the shared answer so the next mount asks Steam for the language again.
 * The settings panel calls this after the player changes the client language.
 */
export function resetClientLanguage(): void {
    languagePromise = null;
}

/** The Steam client language, with the synchronous detection as the first paint. */
export function useClientLanguage(): string {
    const [language, setLanguage] = useState<string>(() => detectLanguage());

    useEffect(() => {
        let alive = true;
        void loadClientLanguageOnce().then((value) => {
            if (alive) {
                setLanguage(value);
            }
        });
        return (): void => {
            alive = false;
        };
    }, []);

    return language;
}

/** The whole dictionary for the current client language; stable per language. */
export function useUiStrings(): UiStrings {
    return uiStrings(useClientLanguage());
}

/** The panel/toast subset for the current client language. */
export function useAchievementPanelStrings(): AchievementPanelStrings {
    return achievementPanelStrings(useClientLanguage());
}
