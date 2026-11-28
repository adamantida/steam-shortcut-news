import { DialogButton, Field, Navigation, TextField, Toggle } from "@steambrew/client";
import React, { useState } from "react";
import { cache_clear } from "../core/backend";
import { defaultConfig, loadConfig, saveConfig, type Config } from "../core/store";

const rowStyle: React.CSSProperties = { display: "flex", flexDirection: "column", gap: "12px", padding: "4px" };

function SettingRow(props: { label: string; description: string; children: React.ReactNode }): JSX.Element {
    return (
        <Field label={props.label} description={props.description} bottomSeparator="standard" focusable>
            {props.children}
        </Field>
    );
}

export function SettingsContent(): JSX.Element {
    const [config, setConfig] = useState<Config>(() => loadConfig());
    const [status, setStatus] = useState<string | null>(null);

    const update = (patch: Partial<Config>): void => {
        const next = { ...config, ...patch };
        setConfig(next);
        saveConfig(next);
    };

    return (
        <div style={rowStyle}>
            <SettingRow
                label="Steam Web API key"
                description="Only needed for achievements. Get a free key at steamcommunity.com/dev/apikey. News work without it."
            >
                <TextField
                    value={config.apiKey}
                    onChange={(event: React.ChangeEvent<HTMLInputElement>) => update({ apiKey: event.currentTarget.value.trim() })}
                />
            </SettingRow>

            <SettingRow label="Language" description="Used for achievement text and for the store search when matching names.">
                <TextField
                    value={config.language}
                    onChange={(event: React.ChangeEvent<HTMLInputElement>) => update({ language: event.currentTarget.value.trim() })}
                />
            </SettingRow>

            <SettingRow
                label="Find games on Steam automatically"
                description="Shortcut names are searched on the Steam store. You can always correct the match per game."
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

            <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
                <DialogButton onClick={() => Navigation.Navigate("/shortcut-news")}>Open news page</DialogButton>
                <DialogButton
                    onClick={() => {
                        void cache_clear().then(() => setStatus("Cache cleared."));
                    }}
                >
                    Clear cache
                </DialogButton>
                <DialogButton
                    onClick={() => {
                        try {
                            localStorage.removeItem("steam-shortcut-news.mapping");
                            setStatus("Game matches reset. Reload the page to search again.");
                        } catch {
                            setStatus("Could not reset the matches.");
                        }
                    }}
                >
                    Reset game matches
                </DialogButton>
                <DialogButton
                    onClick={() => {
                        setConfig({ ...defaultConfig });
                        saveConfig(defaultConfig);
                        setStatus("Settings restored to defaults.");
                    }}
                >
                    Reset settings
                </DialogButton>
            </div>

            {status && <div style={{ color: "#8f98a0", fontSize: "12px" }}>{status}</div>}
        </div>
    );
}
