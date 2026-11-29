import { DialogButton, Focusable, Spinner, TextField } from "@steambrew/client";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { fetchAppDetails, fetchNews } from "../core/api";
import { debugLog, warn } from "../core/debug";
import type { ApiFailure } from "../core/errors";
import { getShortcuts, type ShortcutInfo } from "../core/library";
import { loadAchievementsFor, resolveShortcut, type AchievementView } from "../core/resolve";
import { takeSelection, takeTab } from "../core/selection";
import { parseAppIdInput, type Mapping, type NewsItem } from "../core/steam";
import { loadMapping, saveMapping } from "../core/store";
import { failureText, STRINGS } from "../core/strings";
import {
    ACCENT,
    CARD_BORDER,
    DIVIDER,
    FAINT,
    HEADING,
    MUTED,
    TEXT,
    errorStyle,
    keyValueStyle,
    mutedStyle,
    pageStyle,
    panelStyle,
    sidebarStyle,
    contentStyle,
} from "../core/theme";
import { useConfig, useMapping } from "../core/use-store";
import { AchievementsView } from "./achievements-view";
import { NewsList, UpdatesList } from "./news-list";

type Tab = "news" | "updates" | "achievements";

const tabStyleBase: React.CSSProperties = {
    padding: "6px 12px",
    cursor: "pointer",
};

function TabButton(props: { active: boolean; onClick: () => void; children: React.ReactNode }): JSX.Element {
    return (
        <Focusable
            onActivate={props.onClick}
            onClick={props.onClick}
            style={{
                ...tabStyleBase,
                color: props.active ? HEADING : MUTED,
                borderBottom: "2px solid " + (props.active ? ACCENT : "transparent"),
                fontWeight: props.active ? 600 : 400,
            }}
        >
            {props.children}
        </Focusable>
    );
}

function LoadingLine(props: { text: string }): JSX.Element {
    return (
        <div style={{ display: "flex", gap: "8px", alignItems: "center", color: MUTED, fontSize: "13px" }}>
            <Spinner style={{ width: 16, height: 16 }} /> {props.text}
        </div>
    );
}

function mappingDescription(mapping: Mapping | null, autoResolve: boolean): string {
    if (!mapping) {
        return autoResolve ? "No Steam match yet" : "Automatic matching is off — set the AppID by hand";
    }
    const verified =
        mapping.source === "store" ? (mapping.verified ? " · verified via appdetails" : " · unverified store match") : "";
    return "Steam: " + mapping.name + " (AppID " + mapping.steamAppId + ")" + verified;
}

export function ShortcutNewsPage(): JSX.Element {
    const config = useConfig();
    const mappingTable = useMapping();

    const [shortcuts, setShortcuts] = useState<ShortcutInfo[]>(() => getShortcuts());
    const [pendingSelection] = useState<number | null>(() => takeSelection());
    const [pendingTab] = useState<Tab | null>(() => takeTab());
    const [selected, setSelected] = useState<number | null>(null);
    const [tab, setTab] = useState<Tab>(() => pendingTab ?? "news");
    const [actionNotice, setActionNotice] = useState<string | null>(null);
    const [matchNotice, setMatchNotice] = useState<string | null>(null);

    const [news, setNews] = useState<NewsItem[]>([]);
    const [newsLoading, setNewsLoading] = useState(false);
    const [newsError, setNewsError] = useState<ApiFailure | null>(null);
    const [newsRefresh, setNewsRefresh] = useState(0);

    const [achievementView, setAchievementView] = useState<AchievementView | null>(null);
    const [achievementGameId, setAchievementGameId] = useState<number | null>(null);
    const [achievementsLoading, setAchievementsLoading] = useState(false);
    const [achievementsRefresh, setAchievementsRefresh] = useState(0);

    const [editorOpen, setEditorOpen] = useState(false);
    const [manualValue, setManualValue] = useState("");
    const [manualBusy, setManualBusy] = useState(false);

    const newsToken = useRef(0);
    const achievementsToken = useRef(0);

    const selectedShortcut = useMemo(
        () => shortcuts.find((shortcut) => shortcut.appid === selected) ?? null,
        [shortcuts, selected],
    );
    const currentMapping = selected !== null ? mappingTable[String(selected)] ?? null : null;

    // The collection store may still be filling when the page mounts. Retry briefly
    // instead of showing "no shortcuts" on a healthy library.
    useEffect(() => {
        if (shortcuts.length > 0) {
            return (): void => undefined;
        }
        let attempts = 0;
        const timer = setInterval(() => {
            attempts += 1;
            const list = getShortcuts();
            if (list.length > 0) {
                setShortcuts(list);
                clearInterval(timer);
            } else if (attempts >= 10) {
                clearInterval(timer);
            }
        }, 1000);
        return (): void => clearInterval(timer);
    }, [shortcuts.length]);

    // Preselect the shortcut the card handed over, or the first one in the library.
    useEffect(() => {
        if (shortcuts.length === 0) {
            return;
        }
        if (selected !== null && shortcuts.some((shortcut) => shortcut.appid === selected)) {
            return;
        }
        const wanted =
            pendingSelection !== null && shortcuts.some((shortcut) => shortcut.appid === pendingSelection)
                ? pendingSelection
                : shortcuts[0].appid;
        setSelected(wanted);
    }, [shortcuts, selected, pendingSelection]);

    // News: resolve a match first, then fetch. A successful match emits saveMapping and
    // re-runs this effect with the stored mapping, so each request happens once.
    useEffect(() => {
        newsToken.current += 1;
        const token = newsToken.current;
        setMatchNotice(null);

        if (!selectedShortcut) {
            setNews([]);
            setNewsError(null);
            setNewsLoading(false);
            return (): void => {
                newsToken.current += 1;
            };
        }

        const stored = mappingTable[String(selectedShortcut.appid)] ?? null;
        setNews([]);
        setNewsError(null);

        if (!stored) {
            if (!config.autoResolve) {
                setNewsLoading(false);
                setMatchNotice("No Steam match yet. Set the AppID by hand, or enable automatic matching in the settings.");
                return (): void => {
                    newsToken.current += 1;
                };
            }

            setNewsLoading(true);
            void (async () => {
                const resolved = await resolveShortcut(selectedShortcut, config);
                if (token !== newsToken.current) {
                    return;
                }
                if (!resolved) {
                    warn("no Steam match for", selectedShortcut.name);
                    setNewsLoading(false);
                    setMatchNotice("This shortcut could not be matched to Steam. Set the AppID by hand.");
                }
                // On success the mapping subscription re-runs this effect and fetches news.
            })();
            return (): void => {
                newsToken.current += 1;
            };
        }

        setNewsLoading(true);
        void (async () => {
            const result = await fetchNews(stored.steamAppId, config.language);
            if (token !== newsToken.current) {
                return;
            }
            if (result.error) {
                setNewsError(result.error);
                setNewsLoading(false);
                return;
            }
            debugLog(selectedShortcut.name, "->", stored.steamAppId, "news:", result.data.length);
            setNews(result.data);
            setNewsLoading(false);
        })();

        return (): void => {
            newsToken.current += 1;
        };
    }, [selectedShortcut, mappingTable, config, newsRefresh]);

    // Achievements: clear the previous game's view before every load, and only accept
    // the answer of the latest token.
    useEffect(() => {
        achievementsToken.current += 1;
        const token = achievementsToken.current;

        setAchievementView(null);
        setAchievementGameId(null);
        setAchievementsLoading(false);

        if (tab !== "achievements" || !currentMapping) {
            return (): void => {
                achievementsToken.current += 1;
            };
        }

        // Claim the slot before the request starts: a render between this effect and
        // the answer shows a spinner, never the previous game's list or a false error.
        setAchievementGameId(currentMapping.steamAppId);
        setAchievementsLoading(true);
        void (async () => {
            try {
                const view = await loadAchievementsFor(currentMapping.steamAppId, config, currentMapping.appid);
                if (token !== achievementsToken.current) {
                    return;
                }
                setAchievementView(view);
            } catch {
                if (token === achievementsToken.current) {
                    setActionNotice("Achievements could not be loaded. Try again.");
                }
            } finally {
                if (token === achievementsToken.current) {
                    setAchievementsLoading(false);
                }
            }
        })();

        return (): void => {
            achievementsToken.current += 1;
        };
    }, [tab, currentMapping, config, achievementsRefresh]);

    const rescan = useCallback(() => {
        const list = getShortcuts();
        setShortcuts(list);
        setActionNotice(
            list.length === 0
                ? "No non-Steam shortcuts found yet. Add one through Steam, then rescan."
                : "Found " + list.length + " non-Steam shortcut" + (list.length === 1 ? "" : "s") + ".",
        );
    }, []);

    const refreshAll = useCallback(() => {
        setNewsRefresh((value) => value + 1);
        setAchievementsRefresh((value) => value + 1);
    }, []);

    const selectShortcut = useCallback((appid: number) => {
        setSelected(appid);
        setActionNotice(null);
        setEditorOpen(false);
    }, []);

    const applyManual = useCallback(async () => {
        if (!selectedShortcut) {
            return;
        }

        const steamAppId = parseAppIdInput(manualValue);
        if (!steamAppId) {
            setActionNotice("That does not look like a Steam AppID or a store link.");
            return;
        }

        setManualBusy(true);
        const details = await fetchAppDetails(steamAppId, config.language);
        setManualBusy(false);

        let name = selectedShortcut.name;
        if (details.error) {
            setActionNotice("Could not verify AppID " + steamAppId + " with Steam (" + failureText(details.error) + "). Saved as a manual match.");
        } else if (!details.data) {
            // Age gates and region locks make appdetails answer success:false for
            // a perfectly valid AppID. The user typed it on purpose: keep it.
            setActionNotice(
                "Steam did not confirm AppID " + steamAppId + " (age or region gate). Saved as a manual match.",
            );
        } else if (details.data.type !== "game") {
            setActionNotice("AppID " + steamAppId + " is a " + (details.data.type || "non-game entry") + ", not a game.");
            return;
        } else {
            name = details.data.name || name;
            setActionNotice("Matched to " + name + ".");
        }

        // appdetails may take a moment; re-read the mapping so a card write is not lost.
        const next: Record<string, Mapping> = { ...loadMapping() };
        next[String(selectedShortcut.appid)] = {
            appid: selectedShortcut.appid,
            steamAppId,
            name,
            source: "manual",
            confirmed: true,
        };
        saveMapping(next);
        setEditorOpen(false);
        setManualValue(String(steamAppId));
    }, [selectedShortcut, manualValue, config.language, mappingTable]);

    const clearMapping = useCallback(() => {
        if (!selectedShortcut) {
            return;
        }
        const next: Record<string, Mapping> = { ...mappingTable };
        delete next[String(selectedShortcut.appid)];
        saveMapping(next);
        setEditorOpen(false);
        setActionNotice("Match cleared. Automatic matching can run again on the next refresh.");
    }, [selectedShortcut, mappingTable]);

    const toggleEditor = useCallback(() => {
        setEditorOpen((value) => {
            const next = !value;
            if (next) {
                setManualValue(currentMapping ? String(currentMapping.steamAppId) : "");
            }
            return next;
        });
    }, [currentMapping]);

    if (shortcuts.length === 0) {
        return (
            <div style={{ padding: "24px", color: TEXT }}>
                <div style={{ ...panelStyle, maxWidth: "640px" }}>
                    <div style={{ color: HEADING, fontWeight: 600, marginBottom: 6 }}>No non-Steam shortcuts yet</div>
                    <div style={{ ...mutedStyle, marginBottom: 10 }}>
                        Add a game through Steam (Games → Add a Non-Steam Game), then come back and rescan the library.
                    </div>
                    <DialogButton onClick={rescan}>{STRINGS.rescan}</DialogButton>
                </div>
            </div>
        );
    }

    return (
        <div style={pageStyle}>
            <div style={sidebarStyle}>
                {shortcuts.map((shortcut) => {
                    const mapped = mappingTable[String(shortcut.appid)];
                    const active = shortcut.appid === selected;
                    return (
                        <Focusable
                            key={shortcut.appid}
                            onActivate={() => selectShortcut(shortcut.appid)}
                            onClick={() => selectShortcut(shortcut.appid)}
                            style={{
                                padding: "8px 10px",
                                borderRadius: "6px",
                                cursor: "pointer",
                                background: active ? "rgba(102,192,244,0.15)" : "transparent",
                                color: active ? HEADING : TEXT,
                                display: "flex",
                                flexDirection: "column",
                                gap: "2px",
                            }}
                        >
                            <span style={{ fontWeight: active ? 600 : 400 }}>{shortcut.name}</span>
                            <span style={{ fontSize: "11px", color: mapped ? MUTED : FAINT }}>
                                {mapped ? mapped.name : "not linked to Steam"}
                            </span>
                        </Focusable>
                    );
                })}
            </div>

            <div style={contentStyle}>
                <div style={{ display: "flex", alignItems: "center", gap: "12px", flexWrap: "wrap" }}>
                    <div style={{ flex: 1, minWidth: "200px" }}>
                        <div style={{ color: HEADING, fontSize: "18px", fontWeight: 600 }}>
                            {selectedShortcut ? selectedShortcut.name : STRINGS.pluginTitle}
                        </div>
                        <div style={{ fontSize: "12px", color: MUTED }}>{mappingDescription(currentMapping, config.autoResolve)}</div>
                    </div>
                    <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
                        <DialogButton onClick={refreshAll} disabled={newsLoading}>
                            {STRINGS.refresh}
                        </DialogButton>
                        <DialogButton onClick={toggleEditor}>{STRINGS.setAppId}</DialogButton>
                        <DialogButton onClick={rescan}>{STRINGS.rescan}</DialogButton>
                    </div>
                </div>

                {editorOpen ? (
                    <div style={{ display: "flex", gap: "8px", alignItems: "center", flexWrap: "wrap" }}>
                        <div style={{ width: "260px" }}>
                            <TextField
                                value={manualValue}
                                onChange={(event: React.ChangeEvent<HTMLInputElement>) => setManualValue(event.currentTarget.value)}
                            />
                        </div>
                        <DialogButton onClick={() => void applyManual()} disabled={manualBusy}>
                            {manualBusy ? "Checking…" : "Apply"}
                        </DialogButton>
                        <DialogButton onClick={clearMapping} disabled={!currentMapping}>
                            {STRINGS.clearMatch}
                        </DialogButton>
                        <span style={{ fontSize: "12px", color: MUTED }}>
                            AppID or a store link, for example 2054970 or store.steampowered.com/app/2054970
                        </span>
                    </div>
                ) : null}

                <div style={{ display: "flex", gap: "4px", borderBottom: DIVIDER }}>
                    <TabButton active={tab === "news"} onClick={() => setTab("news")}>
                        {STRINGS.news}
                    </TabButton>
                    <TabButton active={tab === "updates"} onClick={() => setTab("updates")}>
                        {STRINGS.updates}
                    </TabButton>
                    <TabButton active={tab === "achievements"} onClick={() => setTab("achievements")}>
                        {STRINGS.achievements}
                    </TabButton>
                </div>

                {actionNotice || matchNotice ? (
                    <div style={{ color: MUTED, fontSize: "12px" }}>{actionNotice ?? matchNotice}</div>
                ) : null}

                {tab === "news" ? (
                    <>
                        {newsLoading ? <LoadingLine text="Loading news…" /> : null}
                        {!newsLoading && newsError ? (
                            <div style={{ ...errorStyle, display: "flex", gap: "8px", alignItems: "center", flexWrap: "wrap" }}>
                                <div style={{ flex: 1, minWidth: "180px" }}>{failureText(newsError)}</div>
                                <DialogButton onClick={refreshAll}>{STRINGS.retry}</DialogButton>
                            </div>
                        ) : null}
                        {!newsLoading && !newsError ? (
                            <NewsList
                                items={news}
                                big
                                emptyText={currentMapping ? STRINGS.noNews : "No Steam match yet. Set the AppID to load news."}
                            />
                        ) : null}
                    </>
                ) : null}

                {tab === "updates" ? (
                    <>
                        {newsLoading ? <LoadingLine text="Loading updates…" /> : null}
                        {!newsLoading && newsError ? (
                            <div style={{ ...errorStyle, display: "flex", gap: "8px", alignItems: "center", flexWrap: "wrap" }}>
                                <div style={{ flex: 1, minWidth: "180px" }}>{failureText(newsError)}</div>
                                <DialogButton onClick={refreshAll}>{STRINGS.retry}</DialogButton>
                            </div>
                        ) : null}
                        {!newsLoading && !newsError ? <UpdatesList items={news} emptyText={STRINGS.noUpdates} /> : null}
                    </>
                ) : null}

                {tab === "achievements" ? (
                    !currentMapping ? (
                        <div style={panelStyle}>Set a Steam match for this shortcut first, then achievements can load.</div>
                    ) : (
                        <AchievementsView
                            view={achievementGameId === currentMapping.steamAppId ? achievementView : null}
                            loading={
                                achievementsLoading
                                || achievementGameId !== currentMapping.steamAppId
                            }
                            showHidden={config.showHiddenAchievements}
                            onRefresh={refreshAll}
                        />
                    )
                ) : null}

                <div style={{ ...keyValueStyle, marginTop: "auto", paddingTop: "8px", borderTop: CARD_BORDER }}>
                    News from the Steam Web API. Achievements need a key; progress is shown only when Steam or a local store actually has it.
                </div>
            </div>
        </div>
    );
}
