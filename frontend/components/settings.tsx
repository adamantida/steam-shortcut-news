import { DialogButton, Dropdown, Field, TextField, Toggle } from "@steambrew/client";
import React, { useEffect, useState } from "react";
import { clearApiCaches } from "../core/api";
import { clearContextCache, getContext } from "../core/context";
import { clearEmulatorFixes } from "../core/emulator-schema";
import { openNewsPage } from "../core/navigation";
import { getOwnedGames, invalidateOwnedGames } from "../core/resolve";
import { defaultConfig, saveConfig, saveMapping } from "../core/store";
import { ACCENT, DANGER, MUTED, SUCCESS } from "../core/theme";
import type { UnlockEvent } from "../core/unlocks";
import { useClientLanguage, useUiStrings } from "../core/use-language";
import { useConfig } from "../core/use-store";
import { AchievementToastCard } from "./unlock-toast";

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
    const ui = useUiStrings();
    const config = useConfig();
    const clientLanguage = useClientLanguage();
    const [keyDraft, setKeyDraft] = useState(config.apiKey);
    const [test, setTest] = useState<KeyTest>({ kind: "idle", message: "" });
    const [status, setStatus] = useState<string | null>(null);
    const [confirm, setConfirm] = useState<"mapping" | "settings" | null>(null);
    const [toastPreview, setToastPreview] = useState<UnlockEvent | null>(null);

    useEffect(() => {
        setKeyDraft(config.apiKey);
    }, [config.apiKey]);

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
            setTest({ kind: "error", message: ui.pasteKeyFirst });
            return;
        }

        const next = { ...config, apiKey };
        saveConfig(next);
        invalidateOwnedGames();
        setTest({ kind: "testing", message: ui.checkingKey });

        // A previous key may have left a 403 in the backend cache; clear it before testing.
        await clearApiCaches();
        const result = await getOwnedGames(next, { force: true });
        if (result.error) {
            setTest({ kind: "error", message: ui.failureText(result.error) });
            return;
        }
        if (result.games === null) {
            // "Private profile" and "the account could not be determined" both end
            // as unknown ownership; do not blame privacy settings for the latter.
            const context = await getContext();
            const accountKnown = context !== null && context.steamidKnown && context.steamid64.length > 0;
            setTest({
                kind: "error",
                message: accountKnown
                    ? (result.visible ? ui.libraryUnavailable : ui.libraryPrivate)
                    : ui.failureText({ kind: "no-context" }),
            });
            return;
        }
        setTest({ kind: "ok", message: ui.keyWorks(result.games.length) });
    };

    const showTestToast = (): void => {
        setToastPreview({
            appid: 0,
            steamAppId: 0,
            gameName: ui.pluginTitle,
            achievement: {
                apiname: "shortcut-news.test." + Date.now(),
                displayName: ui.testAchievement,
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
        // #13: the cached SteamID context must not survive a "Switch User".
        clearContextCache();
        setStatus(cleared ? ui.cacheCleared : ui.cacheBackendDown);
    };

    const resetMatches = (): void => {
        saveMapping({});
        setConfirm(null);
        setStatus(ui.matchesReset);
    };

    const resetSettings = (): void => {
        saveConfig(defaultConfig);
        setConfirm(null);
        setStatus(ui.settingsReset);
    };

    const testStyle: React.CSSProperties = {
        color: test.kind === "error" ? DANGER : test.kind === "ok" ? SUCCESS : MUTED,
        fontSize: "12px",
    };

    return (
        <div style={rowStyle}>
            <SettingRow label={ui.apiKeyLabel} description={ui.apiKeyDescription}>
                <div style={{ display: "flex", gap: "8px", flexWrap: "wrap", alignItems: "center" }}>
                    <div style={{ flex: 1, minWidth: "220px" }}>
                        <TextField
                            value={keyDraft}
                            bIsPassword={false}
                            onChange={(event: React.ChangeEvent<HTMLInputElement>) => setKeyDraft(event.currentTarget.value)}
                        />
                    </div>
                    <DialogButton onClick={() => void saveAndTest()} disabled={test.kind === "testing"}>
                        {test.kind === "testing" ? ui.testing : ui.saveAndTest}
                    </DialogButton>
                </div>
                {test.message ? <div style={testStyle}>{test.message}</div> : null}
            </SettingRow>

            <SettingRow label={ui.languageLabel} description={ui.languageDescription}>
                <div style={{ display: "flex", gap: "8px", flexWrap: "wrap", alignItems: "center" }}>
                    <div style={{ minWidth: "220px" }}>
                        <Dropdown
                            rgOptions={LANGUAGE_OPTIONS}
                            selectedOption={config.language}
                            focusable
                            onChange={(option) => update({ language: String(option.data) })}
                        />
                    </div>
                    <DialogButton onClick={() => update({ language: clientLanguage })}>{ui.useClientLanguage}</DialogButton>
                </div>
                <div style={{ color: MUTED, fontSize: "11px", marginTop: "4px" }}>
                    {ui.clientReports(clientLanguage)}
                </div>
            </SettingRow>

            <SettingRow label={ui.autoResolveLabel} description={ui.autoResolveDescription}>
                <Toggle value={config.autoResolve} onChange={(value: boolean) => update({ autoResolve: value })} />
            </SettingRow>

            <SettingRow label={ui.hiddenLabel} description={ui.hiddenDescription}>
                <Toggle
                    value={config.showHiddenAchievements}
                    onChange={(value: boolean) => update({ showHiddenAchievements: value })}
                />
            </SettingRow>

            <SettingRow label={ui.emulatorLabel} description={ui.emulatorDescription}>
                <Toggle
                    value={config.readEmulatorStores}
                    onChange={(value: boolean) => update({ readEmulatorStores: value })}
                />
            </SettingRow>

            <SettingRow label={ui.toastsLabel} description={ui.toastsDescription}>
                <Toggle value={config.showUnlockToasts} onChange={(value: boolean) => update({ showUnlockToasts: value })} />
            </SettingRow>

            <SettingRow label={ui.toastPreviewLabel} description={ui.toastPreviewDescription}>
                <DialogButton onClick={showTestToast}>{ui.showTestToast}</DialogButton>
            </SettingRow>

            <div style={actionsStyle}>
                <DialogButton onClick={() => openNewsPage()}>{ui.openNewsPage}</DialogButton>
                <DialogButton onClick={() => void clearCache()}>{ui.clearCache}</DialogButton>
                {confirm === "mapping" ? (
                    <>
                        <DialogButton onClick={resetMatches}>{ui.confirmResetMatches}</DialogButton>
                        <DialogButton onClick={() => setConfirm(null)}>{ui.cancel}</DialogButton>
                    </>
                ) : (
                    <DialogButton onClick={() => setConfirm("mapping")}>{ui.resetMatches}</DialogButton>
                )}
                <DialogButton
                    onClick={() => {
                        clearEmulatorFixes();
                        setStatus(ui.emulatorFixesCleared);
                    }}
                >
                    {ui.resetEmulatorFixes}
                </DialogButton>
                {confirm === "settings" ? (
                    <>
                        <DialogButton onClick={resetSettings}>{ui.confirmResetSettings}</DialogButton>
                        <DialogButton onClick={() => setConfirm(null)}>{ui.cancel}</DialogButton>
                    </>
                ) : (
                    <DialogButton onClick={() => setConfirm("settings")}>{ui.resetSettings}</DialogButton>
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
                        actionLabel={ui.cancel}
                        onClick={() => setToastPreview(null)}
                    />
                </div>
            ) : null}
        </div>
    );
}
