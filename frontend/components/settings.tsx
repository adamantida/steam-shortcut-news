import { DialogButton, Dropdown, Field, TextField, Toggle } from "@steambrew/client";
import React, { useEffect, useState } from "react";
import { clearApiCaches } from "../core/api";
import { openNewsPage } from "../core/navigation";
import { getOwnedGames, invalidateOwnedGames } from "../core/resolve";
import { defaultConfig, detectLanguage, detectLanguageAsync, saveConfig, saveMapping } from "../core/store";
import { clearEmulatorFixes } from "../core/emulator-schema";
import { failureText } from "../core/strings";
import type { UnlockEvent } from "../core/unlocks";
import { AchievementToastCard } from "./unlock-toast";
import { ACCENT, DANGER, MUTED, SUCCESS } from "../core/theme";
import { useConfig } from "../core/use-store";

const LANGUAGE_OPTIONS = [
    { data: "english", label: "English" },
    { data: "german", label: "Deutsch" },
    { data: "french", label: "Français" },
    { data: "spanish", label: "Español" },
    { data: "italian", label: "Italiano" },
    { data: "portuguese", label: "Português" },
    { data: "brazilian", label: "Português (Brasil)" },
    { data: "polish", label: "Polski" },
    { data: "russian", label: "Русский" },
    { data: "japanese", label: "日本語" },
    { data: "korean", label: "한국어" },
    { data: "schinese", label: "简体中文" },
    { data: "tchinese", label: "繁體中文" },
    { data: "turkish", label: "Türkçe" },
    { data: "thai", label: "ไทย" },
    { data: "vietnamese", label: "Tiếng Việt" },
    { data: "ukrainian", label: "Українська" },
    { data: "czech", label: "Čeština" },
    { data: "danish", label: "Dansk" },
    { data: "dutch", label: "Nederlands" },
    { data: "finnish", label: "Suomi" },
    { data: "hungarian", label: "Magyar" },
    { data: "norwegian", label: "Norsk" },
    { data: "romanian", label: "Română" },
    { data: "swedish", label: "Svenska" },
    { data: "indonesian", label: "Bahasa Indonesia" },
    { data: "greek", label: "Ελληνικά" },
    { data: "bulgarian", label: "Български" },
    { data: "arabic", label: "العربية" },
    { data: "latam", label: "Español (Latinoamérica)" },
];

const rowStyle: React.CSSProperties = { display: "flex", flexDirection: "column", gap: "12px", padding: "4px" };
const actionsStyle: React.CSSProperties = { display: "flex", gap: "8px", flexWrap: "wrap", alignItems: "center" };

type KeyTest = { kind: "idle" | "testing" | "ok" | "error"; message: string };

function SettingRow(props: { label: string; description: string; children: React.ReactNode }): JSX.Element {
    return (
        <Field label={props.label} description={props.description} bottomSeparator="standard" focusable>
            {props.children}
        </Field>
    );
}

export function SettingsContent(): JSX.Element {
    const config = useConfig();
    const [keyDraft, setKeyDraft] = useState(config.apiKey);
    const [test, setTest] = useState<KeyTest>({ kind: "idle", message: "" });
    const [status, setStatus] = useState<string | null>(null);
    const [confirm, setConfirm] = useState<"mapping" | "settings" | null>(null);
    const [clientLanguage, setClientLanguage] = useState<string>(() => detectLanguage());
    const [toastPreview, setToastPreview] = useState<UnlockEvent | null>(null);

    useEffect(() => {
        setKeyDraft(config.apiKey);
    }, [config.apiKey]);

    // The Steam language API is async; show the real client language once it resolves.
    useEffect(() => {
        let alive = true;
        void detectLanguageAsync().then((value) => {
            if (alive) {
                setClientLanguage(value);
            }
        });
        return (): void => {
            alive = false;
        };
    }, []);

    // The preview behaves like the real toast: it disappears after a few seconds.
    useEffect(() => {
        if (!toastPreview) {
            return (): void => undefined;
        }
        const timer = setTimeout(() => setToastPreview(null), 5500);
        return (): void => {
            clearTimeout(timer);
        };
    }, [toastPreview]);

    const update = (patch: Partial<typeof config>): void => {
        saveConfig({ ...config, ...patch });
        setStatus(null);
        setConfirm(null);
    };

    const saveAndTest = async (): Promise<void> => {
        const apiKey = keyDraft.trim();
        if (!apiKey) {
            saveConfig({ ...config, apiKey: "" });
            invalidateOwnedGames();
            setTest({ kind: "error", message: "Paste a Steam Web API key first. News works without one." });
            return;
        }

        const next = { ...config, apiKey };
        saveConfig(next);
        invalidateOwnedGames();
        setTest({ kind: "testing", message: "Checking the key against your Steam library…" });

        // A previous key may have left a 403 in the backend cache; clear it before testing.
        await clearApiCaches();
        const result = await getOwnedGames(next, { force: true });
        if (result.error) {
            setTest({ kind: "error", message: failureText(result.error) });
            return;
        }
        if (result.games === null) {
            setTest({
                kind: "error",
                message: result.visible
                    ? "Steam did not return your library. Try again later."
                    : "Steam did not share your library. Check the profile privacy settings and try again.",
            });
            return;
        }
        setTest({ kind: "ok", message: "Key works — " + result.games.length + " games visible." });
    };

    const showTestToast = (): void => {
        const russian = clientLanguage.startsWith("russian") || clientLanguage.startsWith("ru");
        setToastPreview({
            appid: 0,
            steamAppId: 0,
            gameName: "Shortcut News",
            achievement: {
                apiname: "shortcut-news.test." + Date.now(),
                displayName: russian ? "Тестовое достижение" : "Test achievement",
                description: "",
                icon: "",
                icongray: "",
                hidden: false,
                unlocked: true,
                unlockTime: Math.floor(Date.now() / 1000),
                globalPercent: 3,
            },
            source: "rune",
        });
    };

    const clearCache = async (): Promise<void> => {
        const cleared = await clearApiCaches();
        invalidateOwnedGames();
        setStatus(
            cleared
                ? "Cache cleared. The owned-games cache was reset too."
                : "Local caches were reset, but the plugin backend did not answer.",
        );
    };

    const resetMatches = (): void => {
        saveMapping({});
        setConfirm(null);
        setStatus("Game matches reset. News will be matched again on the next visit.");
    };

    const resetSettings = (): void => {
        saveConfig(defaultConfig);
        setConfirm(null);
        setStatus("Settings restored to defaults.");
    };

    const testStyle: React.CSSProperties = {
        color: test.kind === "error" ? DANGER : test.kind === "ok" ? SUCCESS : MUTED,
        fontSize: "12px",
    };

    return (
        <div style={rowStyle}>
            <SettingRow
                label="Steam Web API key"
                description="Only needed for achievements. News works without it. Create a free key at steamcommunity.com/dev/apikey."
            >
                <div style={{ display: "flex", gap: "8px", flexWrap: "wrap", alignItems: "center" }}>
                    <div style={{ flex: 1, minWidth: "220px" }}>
                        <TextField
                            value={keyDraft}
                            bIsPassword={false}
                            onChange={(event: React.ChangeEvent<HTMLInputElement>) => setKeyDraft(event.currentTarget.value)}
                        />
                    </div>
                    <DialogButton onClick={() => void saveAndTest()} disabled={test.kind === "testing"}>
                        {test.kind === "testing" ? "Testing…" : "Save & test"}
                    </DialogButton>
                </div>
                {test.message ? <div style={testStyle}>{test.message}</div> : null}
            </SettingRow>

            <SettingRow
                label="Language"
                description="Used for news, achievement text and the store search when matching names. Defaults to the Steam client language."
            >
                <div style={{ display: "flex", gap: "8px", flexWrap: "wrap", alignItems: "center" }}>
                    <div style={{ minWidth: "220px" }}>
                        <Dropdown
                            rgOptions={LANGUAGE_OPTIONS}
                            selectedOption={config.language}
                            focusable
                            onChange={(option) => update({ language: String(option.data) })}
                        />
                    </div>
                    <DialogButton onClick={() => update({ language: clientLanguage })}>Use client language</DialogButton>
                </div>
                <div style={{ color: MUTED, fontSize: "11px", marginTop: "4px" }}>
                    Client reports: {clientLanguage}
                </div>
            </SettingRow>

            <SettingRow
                label="Find games on Steam automatically"
                description="Shortcut names are searched on the Steam store and checked against appdetails. You can always correct the match per game."
            >
                <Toggle value={config.autoResolve} onChange={(value: boolean) => update({ autoResolve: value })} />
            </SettingRow>

            <SettingRow
                label="Reveal hidden achievements"
                description="Show the description of secret achievements even before they are unlocked."
            >
                <Toggle
                    value={config.showHiddenAchievements}
                    onChange={(value: boolean) => update({ showHiddenAchievements: value })}
                />
            </SettingRow>

            <SettingRow
                label="Read local emulator progress"
                description="Read-only progress from Steam API emulators (GSE, Goldberg, RUNE, CODEX, OnlineFix). Works only for games run through such an emulator, and needs a Steam match plus an API key because names and icons come from Steam. Nothing is ever written to those files."
            >
                <Toggle
                    value={config.readEmulatorStores}
                    onChange={(value: boolean) => update({ readEmulatorStores: value })}
                />
            </SettingRow>

            <SettingRow
                label="Achievement toasts"
                description="Show a Steam-style toast when a watched local emulator store earns an achievement while the shortcut page is open."
            >
                <Toggle value={config.showUnlockToasts} onChange={(value: boolean) => update({ showUnlockToasts: value })} />
            </SettingRow>

            <SettingRow
                label="Toast preview"
                description="Show a sample toast to check the look without waiting for an unlock."
            >
                <DialogButton onClick={showTestToast}>Show test toast</DialogButton>
            </SettingRow>

            <div style={actionsStyle}>
                <DialogButton onClick={() => openNewsPage()}>Open news page</DialogButton>
                <DialogButton onClick={() => void clearCache()}>Clear cache</DialogButton>
                {confirm === "mapping" ? (
                    <>
                        <DialogButton onClick={resetMatches}>Confirm reset matches</DialogButton>
                        <DialogButton onClick={() => setConfirm(null)}>Cancel</DialogButton>
                    </>
                ) : (
                    <DialogButton onClick={() => setConfirm("mapping")}>Reset game matches</DialogButton>
                )}
                <DialogButton
                    onClick={() => {
                        clearEmulatorFixes();
                        setStatus("Emulator fix decisions cleared. The panel will ask again on the next game page.");
                    }}
                >
                    Reset emulator fixes
                </DialogButton>
                {confirm === "settings" ? (
                    <>
                        <DialogButton onClick={resetSettings}>Confirm reset settings</DialogButton>
                        <DialogButton onClick={() => setConfirm(null)}>Cancel</DialogButton>
                    </>
                ) : (
                    <DialogButton onClick={() => setConfirm("settings")}>Reset settings</DialogButton>
                )}
            </div>

            {status ? <div style={{ color: ACCENT, fontSize: "12px" }}>{status}</div> : null}

            {toastPreview ? (
                <div
                    style={{
                        position: "fixed",
                        right: 16,
                        bottom: 16,
                        width: 340,
                        zIndex: 2147483000,
                    }}
                >
                    <AchievementToastCard
                        event={toastPreview}
                        language={clientLanguage}
                        onClick={() => setToastPreview(null)}
                    />
                </div>
            ) : null}
        </div>
    );
}
