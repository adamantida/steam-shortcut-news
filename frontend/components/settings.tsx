import { DialogButton, Dropdown, Field, Focusable, TextField, Toggle } from "@steambrew/client";
import React, { useEffect, useRef, useState } from "react";
import { clearApiCaches } from "../core/api";
import { clearContextCache, getContext } from "../core/context";
import { clearEmulatorFixes } from "../core/emulator-schema";
import { getShortcutExe, getShortcuts, type ShortcutInfo } from "../core/library";
import { openNewsPage } from "../core/navigation";
import { installOverlayEverywhere, overlayRefresh, removeOverlayEverywhere, type OverlayBulkGame } from "../core/overlay";
import { clearPluginData, pluginDataStatus, type PluginDataStatus } from "../core/plugin-data";
import { getOwnedGames, invalidateOwnedGames } from "../core/resolve";
import {
    DEFAULT_SOUND_NAME,
    playSound,
    selectSound,
    soundList,
    type SoundListResult,
} from "../core/sound";
import { defaultConfig, loadMapping, saveConfig, saveMapping } from "../core/store";
import type { BulkOverlayAction, UiStrings } from "../core/strings";
import {
    ACCENT,
    BORDER_SOFT,
    DANGER,
    FAINT,
    HEADING,
    LAYER,
    MUTED,
    RADIUS_ICON,
    SPACE,
    SUCCESS,
    TEXT,
    TYPE,
    createActivationGuard,
} from "../core/theme";
import type { UnlockEvent } from "../core/unlocks";
import { resetClientLanguage, useClientLanguage, useUiStrings } from "../core/use-language";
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

const stackStyle: React.CSSProperties = { display: "flex", flexDirection: "column", gap: SPACE.md };
const actionsStyle: React.CSSProperties = { display: "flex", gap: SPACE.sm, flexWrap: "wrap", alignItems: "center" };
/** Field's children container is a row; stacked rows need one full-width column. */
const belowStackStyle: React.CSSProperties = {
    display: "flex",
    flexDirection: "column",
    gap: SPACE.xs,
    width: "100%",
    minWidth: 0,
};

/** The shortcut collection may still be filling when the panel mounts; retry like the page does. */
const LIBRARY_RETRY_INTERVAL_MS = 1000;
const LIBRARY_RETRY_ATTEMPTS = 15;

type KeyTest = { kind: "idle" | "testing" | "ok" | "error"; message: string };

type Notice = { error: boolean; text: string };

/** A3-8: the id of one WAV row, so the arrow keys can move the focus with the selection. */
function soundOptionId(index: number): string {
    return "scn-sound-option-" + index;
}

/** Every reason the sound callables can answer with, in plain words. */
function soundFailureText(ui: UiStrings, reason: string): string {
    switch ((reason || "").trim().toLowerCase()) {
        case "not-found":
            return ui.soundNotFound;
        case "invalid-request":
        case "invalid-name":
        case "write-failed":
            return ui.soundSelectFailed;
        case "no-appdata":
            return ui.soundNoAppData;
        case "invalid-answer":
            return ui.soundLoadFailed;
        default:
            return ui.soundUnavailable;
    }
}

/** One settings card; rows are separated by the shared hairline divider. */
function SettingsGroup(props: { children: React.ReactNode }): JSX.Element {
    const rows = React.Children.toArray(props.children);
    return (
        <div className="scn-card" style={{ padding: SPACE.sm + "px " + SPACE.md + "px" }}>
            {rows.map((row, index) => (
                <React.Fragment key={index}>
                    {index > 0 ? <div className="scn-divider" /> : null}
                    {row}
                </React.Fragment>
            ))}
        </div>
    );
}

/**
 * One row of the plugin settings.
 *
 * Millennium renders this content into a narrow column (~340 px). Steam's
 * `Field` defaults to an inline layout whose control column is capped at 50 %
 * of the row and cannot shrink, so the key row (~400 px of min-content) used to
 * spill past the panel edge. "below" stacks the label, the control and the
 * description across the full panel width — the same layout Steam uses in its
 * own narrow settings windows. Toggle rows keep the inline layout.
 */
function SettingRow(props: {
    label: string;
    description: string;
    layout?: "inline" | "below";
    children: React.ReactNode;
}): JSX.Element {
    return (
        <Field
            label={props.label}
            description={props.description}
            childrenLayout={props.layout ?? "inline"}
            bottomSeparator="none"
            padding="compact"
            focusable
        >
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
    // A failed save tints the same line red instead of claiming the setting applied.
    const [statusError, setStatusError] = useState(false);
    const [confirm, setConfirm] = useState<"mapping" | "settings" | "data" | "bulkRemove" | null>(null);
    const [toastPreview, setToastPreview] = useState<UnlockEvent | null>(null);
    const [soundLibrary, setSoundLibrary] = useState<SoundListResult | null>(null);
    const [soundBusy, setSoundBusy] = useState(false);
    const [soundMessage, setSoundMessage] = useState<Notice | null>(null);
    const [pluginData, setPluginData] = useState<PluginDataStatus | null>(null);
    const [dataBusy, setDataBusy] = useState(false);
    const [dataMessage, setDataMessage] = useState<Notice | null>(null);
    const [shortcuts, setShortcuts] = useState<ShortcutInfo[] | null>(() => getShortcuts());
    const [bulkBusy, setBulkBusy] = useState<BulkOverlayAction | null>(null);
    const [bulkProgress, setBulkProgress] = useState<{ done: number; total: number } | null>(null);
    const [bulkMessage, setBulkMessage] = useState<Notice | null>(null);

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

    // The sound and the data root live in the backend; read both once the panel opens.
    useEffect(() => {
        let alive = true;
        void soundList().then((result) => {
            if (alive) {
                setSoundLibrary(result);
            }
        });
        void pluginDataStatus().then((result) => {
            if (alive) {
                setPluginData(result);
            }
        });
        return (): void => {
            alive = false;
        };
    }, []);

    // The library may still be filling when the settings panel mounts. Keep reading
    // it until a non-empty answer proves it, so the bulk buttons are not dead on a
    // client that just started.
    useEffect(() => {
        let attempts = 0;
        let timer: ReturnType<typeof setInterval> | null = null;
        const stop = (): void => {
            if (timer !== null) {
                clearInterval(timer);
                timer = null;
            }
        };
        const poll = (): void => {
            attempts += 1;
            const list = getShortcuts();
            if (list !== null) {
                setShortcuts(list);
            }
            if ((list !== null && list.length > 0) || attempts >= LIBRARY_RETRY_ATTEMPTS) {
                stop();
            }
        };
        timer = setInterval(poll, LIBRARY_RETRY_INTERVAL_MS);
        return stop;
    }, []);

    // A2-2: saveConfig answers false when the client refused the write, so a
    // failed save is reported instead of pretending the setting took effect.
    const update = (patch: Partial<typeof config>): void => {
        const failed = !saveConfig({ ...config, ...patch });
        setStatus(failed ? ui.configSaveFailed : null);
        setStatusError(failed);
        setConfirm(null);
    };

    const refreshSound = async (): Promise<void> => {
        setSoundLibrary(await soundList());
    };

    const refreshData = async (): Promise<void> => {
        setPluginData(await pluginDataStatus());
    };

    // The overlay reads the selected WAV from the plugin folder on every toast, so
    // a selection change (and the on/off toggle) only has to refresh its config.
    const syncOverlaySound = async (): Promise<void> => {
        await overlayRefresh(config.toastSound);
    };

    const updateSoundToggle = (value: boolean): void => {
        update({ toastSound: value });
        void overlayRefresh(value);
    };

    const applySound = async (name: string, successText: string): Promise<void> => {
        setSoundBusy(true);
        setSoundMessage(null);
        const result = await selectSound(name);
        setSoundBusy(false);
        if (!result.ok) {
            setSoundMessage({ error: true, text: soundFailureText(ui, result.reason ?? "") });
            return;
        }
        setSoundLibrary((current) => (current ? { ...current, selected: result.selected } : current));
        setSoundMessage({ error: false, text: successText });
        await syncOverlaySound();
    };

    const chooseSound = (name: string): void => {
        void applySound(name, ui.soundSelected(name));
    };

    const previewSound = (): void => {
        void playSound(soundLibrary ? soundLibrary.selected : "");
    };

    const restoreDefaultSound = (): void => {
        void applySound(DEFAULT_SOUND_NAME, ui.soundResetDone);
    };

    const clearCopies = async (): Promise<void> => {
        setDataBusy(true);
        const result = await clearPluginData();
        setDataBusy(false);
        setConfirm(null);
        if (result.ok) {
            setDataMessage({ error: false, text: ui.dataCleared(result.removed, ui.bytes(result.bytes)) });
            await refreshData();
        } else {
            setDataMessage({ error: true, text: ui.dataClearFailed });
        }
    };

    const saveAndTest = async (): Promise<void> => {
        const apiKey = keyDraft.trim();
        if (!apiKey) {
            if (!saveConfig({ ...config, apiKey: "" })) {
                setTest({ kind: "error", message: ui.configSaveFailed });
                return;
            }
            invalidateOwnedGames();
            setTest({ kind: "error", message: ui.pasteKeyFirst });
            return;
        }

        const next = { ...config, apiKey };
        if (!saveConfig(next)) {
            setTest({ kind: "error", message: ui.configSaveFailed });
            return;
        }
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
        setStatusError(false);
    };

    const resetMatches = (): void => {
        const failed = !saveMapping({});
        setConfirm(null);
        setStatus(failed ? ui.configSaveFailed : ui.matchesReset);
        setStatusError(failed);
    };

    const resetSettings = (): void => {
        const failed = !saveConfig(defaultConfig);
        setConfirm(null);
        setStatus(failed ? ui.configSaveFailed : ui.settingsReset);
        setStatusError(failed);
    };

    /**
     * Every shortcut the bulk overlay actions can reach, with the Steam AppID the
     * mapping resolved. null means the library could not be read at all.
     */
    const bulkGames = (): OverlayBulkGame[] | null => {
        const list = getShortcuts();
        if (list === null) {
            return null;
        }
        const mapping = loadMapping();
        return list.map((shortcut) => ({
            appid: shortcut.appid,
            name: shortcut.name,
            exePath: getShortcutExe(shortcut.appid) ?? "",
            steamAppId: mapping[String(shortcut.appid)]?.steamAppId ?? null,
        }));
    };

    // The bulk helpers never throw: a game the backend refuses is counted as
    // failed and named in the result, so a run always ends with a summary.
    const runBulk = async (action: BulkOverlayAction): Promise<void> => {
        const games = bulkGames();
        if (games === null) {
            setBulkMessage({ error: true, text: ui.bulkOverlayNoLibrary });
            return;
        }
        setConfirm(null);
        setBulkMessage(null);
        setBulkBusy(action);
        setBulkProgress({ done: 0, total: games.length });
        const onProgress = (done: number, total: number): void => setBulkProgress({ done, total });
        const result = action === "install"
            ? await installOverlayEverywhere(
                  games,
                  { language: clientLanguage, sound: config.toastSound },
                  onProgress,
              )
            : await removeOverlayEverywhere(games, onProgress);
        setBulkBusy(null);
        setBulkProgress(null);
        setBulkMessage({
            error: result.failed > 0,
            text: ui.bulkOverlaySummary(action, result.done, result.skipped, result.failed, result.reasons),
        });
    };

    const testStyle: React.CSSProperties = {
        color: test.kind === "error" ? DANGER : test.kind === "ok" ? SUCCESS : MUTED,
        fontSize: TYPE.body,
        lineHeight: 1.45,
    };

    // The selected preset, the empty folder, or the reason the backend could not answer.
    const soundStatusLine = soundLibrary === null
        ? ui.checking
        : soundLibrary.ok === false
          ? soundFailureText(ui, soundLibrary.reason ?? "")
          : soundLibrary.selected
            ? ui.soundSelected(soundLibrary.selected)
            : ui.soundListEmpty;
    const soundFolder = soundLibrary !== null && soundLibrary.ok ? soundLibrary.dir : "";
    const soundEntries = soundLibrary !== null && soundLibrary.ok ? soundLibrary.sounds : [];
    const soundSelected = soundLibrary !== null && soundLibrary.ok ? soundLibrary.selected : "";

    // A3-6: a click can arrive as onClick and as onActivate; one guard per WAV
    // row, so choosing two different sounds quickly still applies both.
    const soundGuards = useRef(new Map<string, () => boolean>());
    // A3-8: the row the keyboard cursor sits on, so repeated arrow presses keep
    // moving while the selection answer is still in flight.
    const soundCursor = useRef(-1);

    const chooseSoundOnce = (name: string): void => {
        let guard = soundGuards.current.get(name);
        if (!guard) {
            guard = createActivationGuard();
            soundGuards.current.set(name, guard);
        }
        if (!guard()) {
            return;
        }
        soundCursor.current = soundEntries.findIndex((entry) => entry.name === name);
        chooseSound(name);
    };

    // A3-8: the standard radio-group keyboard contract — the arrows move the
    // selection and the focus, Home/End jump to the first and last entry.
    const handleSoundKeyDown = (event: React.KeyboardEvent<HTMLDivElement>): void => {
        if (soundEntries.length === 0) {
            return;
        }
        const selectedIndex = soundEntries.findIndex((entry) => entry.name === soundSelected);
        const from = soundCursor.current >= 0 ? soundCursor.current : selectedIndex;
        let next = -1;
        if (event.key === "ArrowDown" || event.key === "ArrowRight") {
            next = from < 0 ? 0 : (from + 1) % soundEntries.length;
        } else if (event.key === "ArrowUp" || event.key === "ArrowLeft") {
            next = from < 0 ? soundEntries.length - 1 : (from - 1 + soundEntries.length) % soundEntries.length;
        } else if (event.key === "Home") {
            next = 0;
        } else if (event.key === "End") {
            next = soundEntries.length - 1;
        }
        if (next < 0 || next === from) {
            return;
        }
        event.preventDefault();
        soundCursor.current = next;
        chooseSoundOnce(soundEntries[next].name);
        // The rows live in the client's library document, not in the plugin's own one.
        const node = event.currentTarget.ownerDocument.getElementById(soundOptionId(next));
        node?.focus();
    };

    return (
        <div style={stackStyle}>
            <SettingsGroup>
                <SettingRow label={ui.apiKeyLabel} description={ui.apiKeyDescription} layout="below">
                    <div style={belowStackStyle}>
                        <div style={actionsStyle}>
                            <div style={{ flex: "1 1 180px", minWidth: 0 }}>
                                <TextField
                                    value={keyDraft}
                                    bIsPassword={false}
                                    onChange={(event: React.ChangeEvent<HTMLInputElement>) => setKeyDraft(event.currentTarget.value)}
                                />
                            </div>
                            <DialogButton className="scn-button" onClick={() => void saveAndTest()} disabled={test.kind === "testing"}>
                                {test.kind === "testing" ? ui.testing : ui.saveAndTest}
                            </DialogButton>
                        </div>
                        {test.message ? <div style={testStyle}>{test.message}</div> : null}
                        <div style={{ color: MUTED, fontSize: TYPE.meta, lineHeight: 1.45 }}>
                            {ui.apiKeyStorage}
                        </div>
                    </div>
                </SettingRow>
            </SettingsGroup>

            <SettingsGroup>
                <SettingRow label={ui.languageLabel} description={ui.languageDescription} layout="below">
                    <div style={belowStackStyle}>
                        <div style={actionsStyle}>
                            <div style={{ flex: "1 1 180px", minWidth: 0 }}>
                                <Dropdown
                                    rgOptions={LANGUAGE_OPTIONS}
                                    selectedOption={config.language}
                                    focusable
                                    onChange={(option) => {
                                        update({ language: String(option.data) });
                                        // A2-24: the client-language probe is cached for the
                                        // session; drop it so the next read reflects the choice.
                                        resetClientLanguage();
                                    }}
                                />
                            </div>
                            <DialogButton className="scn-button" onClick={() => update({ language: clientLanguage })}>
                                {ui.useClientLanguage}
                            </DialogButton>
                        </div>
                        <div style={{ color: MUTED, fontSize: TYPE.meta }}>
                            {ui.clientReports(clientLanguage)}
                        </div>
                    </div>
                </SettingRow>
                <SettingRow label={ui.autoResolveLabel} description={ui.autoResolveDescription}>
                    <Toggle value={config.autoResolve} onChange={(value: boolean) => update({ autoResolve: value })} />
                </SettingRow>
            </SettingsGroup>

            <SettingsGroup>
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
                <SettingRow label={ui.toastPreviewLabel} description={ui.toastPreviewDescription} layout="below">
                    <DialogButton className="scn-button" onClick={showTestToast}>
                        {ui.showTestToast}
                    </DialogButton>
                </SettingRow>
            </SettingsGroup>

            <SettingsGroup>
                <SettingRow label={ui.soundLabel} description={ui.soundDescription}>
                    <Toggle value={config.toastSound} onChange={(value: boolean) => updateSoundToggle(value)} />
                </SettingRow>
                <SettingRow label={ui.soundLibrary} description={soundStatusLine} layout="below">
                    <div style={belowStackStyle}>
                        {soundFolder ? (
                            <div
                                style={{
                                    color: MUTED,
                                    fontSize: TYPE.meta,
                                    lineHeight: 1.4,
                                    wordBreak: "break-all",
                                }}
                            >
                                {ui.soundFolder(soundFolder)}
                            </div>
                        ) : null}
                        <div style={actionsStyle}>
                            <DialogButton className="scn-button" onClick={() => void refreshSound()} disabled={soundBusy}>
                                {ui.soundRefresh}
                            </DialogButton>
                            <DialogButton
                                className="scn-button"
                                onClick={previewSound}
                                disabled={soundBusy || !soundSelected}
                            >
                                {ui.soundPlay}
                            </DialogButton>
                            <DialogButton
                                className="scn-button"
                                onClick={restoreDefaultSound}
                                disabled={soundBusy || soundSelected === DEFAULT_SOUND_NAME}
                            >
                                {ui.soundReset}
                            </DialogButton>
                        </div>
                        {soundEntries.length > 0 ? (
                            <div
                                role="radiogroup"
                                aria-label={ui.soundLibrary}
                                onKeyDown={handleSoundKeyDown}
                                style={{
                                    display: "flex",
                                    flexDirection: "column",
                                    gap: 2,
                                    maxHeight: 220,
                                    overflowY: "auto",
                                    border: BORDER_SOFT,
                                    borderRadius: RADIUS_ICON,
                                    padding: SPACE.xs + "px " + SPACE.sm + "px",
                                }}
                            >
                                {soundEntries.map((entry, index) => {
                                    const active = entry.name === soundSelected;
                                    return (
                                        <Focusable
                                            key={entry.name}
                                            id={soundOptionId(index)}
                                            role="radio"
                                            aria-checked={active}
                                            aria-label={entry.name}
                                            // A3-8: one tab stop for the group; the arrows move inside it.
                                            tabIndex={active || (index === 0 && !soundSelected) ? 0 : -1}
                                            className="scn-row"
                                            onActivate={() => chooseSoundOnce(entry.name)}
                                            onClick={() => chooseSoundOnce(entry.name)}
                                            style={{
                                                display: "flex",
                                                alignItems: "center",
                                                gap: SPACE.sm,
                                                padding: "3px 4px",
                                                borderRadius: RADIUS_ICON,
                                                color: active ? HEADING : TEXT,
                                                cursor: "pointer",
                                            }}
                                        >
                                            <span
                                                aria-hidden="true"
                                                style={{
                                                    width: 6,
                                                    height: 6,
                                                    flexShrink: 0,
                                                    borderRadius: "50%",
                                                    background: active ? ACCENT : "transparent",
                                                    border: "1px solid " + (active ? ACCENT : MUTED),
                                                }}
                                            />
                                            <span
                                                style={{
                                                    flex: 1,
                                                    minWidth: 0,
                                                    overflow: "hidden",
                                                    textOverflow: "ellipsis",
                                                    whiteSpace: "nowrap",
                                                }}
                                            >
                                                {entry.name}
                                            </span>
                                            {entry.name === DEFAULT_SOUND_NAME ? (
                                                <span className="scn-chip scn-chip--accent">
                                                    {ui.soundDefaultPreset}
                                                </span>
                                            ) : null}
                                            <span style={{ color: MUTED, fontSize: TYPE.meta, whiteSpace: "nowrap" }}>
                                                {ui.bytes(entry.bytes)}
                                            </span>
                                        </Focusable>
                                    );
                                })}
                            </div>
                        ) : soundLibrary !== null && soundLibrary.ok ? (
                            <div style={{ color: MUTED, fontSize: TYPE.meta, lineHeight: 1.4 }}>
                                {ui.soundListEmpty}
                            </div>
                        ) : null}
                        {soundMessage ? (
                            <div
                                style={{
                                    color: soundMessage.error ? DANGER : SUCCESS,
                                    fontSize: TYPE.body,
                                    lineHeight: 1.45,
                                }}
                            >
                                {soundMessage.text}
                            </div>
                        ) : null}
                    </div>
                </SettingRow>
            </SettingsGroup>

            <SettingsGroup>
                <SettingRow label={ui.dataLabel} description={ui.dataDescription} layout="below">
                    <div style={belowStackStyle}>
                        {pluginData ? (
                            <>
                                <div
                                    style={{
                                        color: MUTED,
                                        fontSize: TYPE.meta,
                                        lineHeight: 1.4,
                                        wordBreak: "break-all",
                                    }}
                                >
                                    {ui.dataRoot(pluginData.root)}
                                </div>
                                <div style={{ color: TEXT, fontSize: TYPE.body }}>
                                    {ui.dataTotal(ui.bytes(pluginData.total), pluginData.games.length)}
                                </div>
                                {pluginData.games.length > 0 ? (
                                    <div
                                        style={{
                                            display: "flex",
                                            flexDirection: "column",
                                            gap: 2,
                                            maxHeight: 220,
                                            overflowY: "auto",
                                            border: BORDER_SOFT,
                                            borderRadius: RADIUS_ICON,
                                            padding: SPACE.xs + "px " + SPACE.sm + "px",
                                        }}
                                    >
                                        {pluginData.games.map((game) => (
                                            <div
                                                key={game.appid}
                                                style={{
                                                    display: "flex",
                                                    alignItems: "baseline",
                                                    gap: SPACE.sm,
                                                    fontSize: TYPE.meta,
                                                    color: TEXT,
                                                }}
                                            >
                                                <span
                                                    title={game.name || String(game.appid)}
                                                    style={{
                                                        flex: 1,
                                                        minWidth: 0,
                                                        overflow: "hidden",
                                                        textOverflow: "ellipsis",
                                                        whiteSpace: "nowrap",
                                                    }}
                                                >
                                                    {game.name || String(game.appid)}
                                                </span>
                                                <span style={{ color: MUTED, whiteSpace: "nowrap" }}>
                                                    {ui.bytes(game.bytes)}
                                                </span>
                                                <span style={{ color: FAINT, whiteSpace: "nowrap" }}>
                                                    {game.updated > 0 ? ui.date(game.updated) : ""}
                                                </span>
                                            </div>
                                        ))}
                                    </div>
                                ) : (
                                    <div style={{ color: MUTED, fontSize: TYPE.meta }}>{ui.dataEmpty}</div>
                                )}
                            </>
                        ) : (
                            <div style={{ color: MUTED, fontSize: TYPE.meta }}>{ui.dataEmpty}</div>
                        )}
                        <div style={actionsStyle}>
                            {confirm === "data" ? (
                                <>
                                    <DialogButton
                                        className="scn-button"
                                        onClick={() => void clearCopies()}
                                        disabled={dataBusy}
                                    >
                                        {ui.dataConfirmClear}
                                    </DialogButton>
                                    <DialogButton className="scn-button" onClick={() => setConfirm(null)}>
                                        {ui.cancel}
                                    </DialogButton>
                                </>
                            ) : (
                                <DialogButton
                                    className="scn-button"
                                    onClick={() => setConfirm("data")}
                                    disabled={dataBusy || !pluginData || pluginData.games.length === 0}
                                >
                                    {ui.dataClear}
                                </DialogButton>
                            )}
                        </div>
                        {dataMessage ? (
                            <div
                                style={{
                                    color: dataMessage.error ? DANGER : SUCCESS,
                                    fontSize: TYPE.body,
                                    lineHeight: 1.45,
                                }}
                            >
                                {dataMessage.text}
                            </div>
                        ) : null}
                    </div>
                </SettingRow>
            </SettingsGroup>

            <SettingsGroup>
                <SettingRow label={ui.bulkOverlayLabel} description={ui.bulkOverlayDescription} layout="below">
                    <div style={belowStackStyle}>
                        <div style={actionsStyle}>
                            <DialogButton
                                className="scn-button"
                                onClick={() => void runBulk("install")}
                                disabled={bulkBusy !== null || shortcuts === null || shortcuts.length === 0}
                            >
                                {ui.bulkOverlayInstall}
                            </DialogButton>
                            {confirm === "bulkRemove" ? (
                                <>
                                    <DialogButton
                                        className="scn-button"
                                        onClick={() => void runBulk("remove")}
                                        disabled={bulkBusy !== null || shortcuts === null || shortcuts.length === 0}
                                    >
                                        {ui.bulkOverlayConfirmRemove}
                                    </DialogButton>
                                    <DialogButton className="scn-button" onClick={() => setConfirm(null)}>
                                        {ui.cancel}
                                    </DialogButton>
                                </>
                            ) : (
                                <DialogButton
                                    className="scn-button"
                                    onClick={() => setConfirm("bulkRemove")}
                                    disabled={bulkBusy !== null || shortcuts === null || shortcuts.length === 0}
                                >
                                    {ui.bulkOverlayRemove}
                                </DialogButton>
                            )}
                        </div>
                        {bulkBusy !== null && bulkProgress !== null ? (
                            <div style={{ color: MUTED, fontSize: TYPE.body, lineHeight: 1.45 }}>
                                {ui.bulkOverlayProgress(bulkBusy, bulkProgress.done, bulkProgress.total)}
                            </div>
                        ) : null}
                        {shortcuts === null ? (
                            <div style={{ color: MUTED, fontSize: TYPE.meta, lineHeight: 1.45 }}>
                                {ui.bulkOverlayNoLibrary}
                            </div>
                        ) : null}
                        {shortcuts !== null && shortcuts.length === 0 ? (
                            <div style={{ color: MUTED, fontSize: TYPE.meta, lineHeight: 1.45 }}>
                                {ui.noShortcutsTitle}
                            </div>
                        ) : null}
                        {bulkMessage ? (
                            <div
                                style={{
                                    color: bulkMessage.error ? DANGER : SUCCESS,
                                    fontSize: TYPE.body,
                                    lineHeight: 1.45,
                                }}
                            >
                                {bulkMessage.text}
                            </div>
                        ) : null}
                    </div>
                </SettingRow>
            </SettingsGroup>

            <SettingsGroup>
                <div style={actionsStyle}>
                    <DialogButton className="scn-button" onClick={() => openNewsPage()}>
                        {ui.openNewsPage}
                    </DialogButton>
                    <DialogButton className="scn-button" onClick={() => void clearCache()}>
                        {ui.clearCache}
                    </DialogButton>
                </div>
                <div
                    style={{
                        display: "flex",
                        flexDirection: "column",
                        gap: SPACE.sm,
                        padding: SPACE.md,
                        border: "1px solid " + DANGER + "59",
                        background: DANGER + "14",
                        borderRadius: RADIUS_ICON,
                    }}
                >
                    <div style={actionsStyle}>
                        {confirm === "mapping" ? (
                            <>
                                <DialogButton className="scn-button" onClick={resetMatches}>
                                    {ui.confirmResetMatches}
                                </DialogButton>
                                <DialogButton className="scn-button" onClick={() => setConfirm(null)}>
                                    {ui.cancel}
                                </DialogButton>
                            </>
                        ) : (
                            <DialogButton className="scn-button" onClick={() => setConfirm("mapping")}>
                                {ui.resetMatches}
                            </DialogButton>
                        )}
                        <DialogButton
                            className="scn-button"
                            onClick={() => {
                                clearEmulatorFixes();
                                setStatus(ui.emulatorFixesCleared);
                                setStatusError(false);
                            }}
                        >
                            {ui.resetEmulatorFixes}
                        </DialogButton>
                        {confirm === "settings" ? (
                            <>
                                <DialogButton className="scn-button" onClick={resetSettings}>
                                    {ui.confirmResetSettings}
                                </DialogButton>
                                <DialogButton className="scn-button" onClick={() => setConfirm(null)}>
                                    {ui.cancel}
                                </DialogButton>
                            </>
                        ) : (
                            <DialogButton className="scn-button" onClick={() => setConfirm("settings")}>
                                {ui.resetSettings}
                            </DialogButton>
                        )}
                    </div>
                </div>
                {status ? (
                    <div style={{ color: statusError ? DANGER : ACCENT, fontSize: TYPE.body, lineHeight: 1.45 }}>
                        {status}
                    </div>
                ) : null}
            </SettingsGroup>

            {toastPreview ? (
                <div
                    style={{
                        position: "fixed",
                        right: 16,
                        bottom: 16,
                        width: 360,
                        maxWidth: "calc(100vw - 32px)",
                        // A3-4: the preview is a toast, so it uses the toast layer
                        // (2147483647) above the floating card (2147482000).
                        zIndex: LAYER.toast,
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
