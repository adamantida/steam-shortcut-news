import { DialogButton, Focusable, Spinner, TextField } from "@steambrew/client";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { clearApiCaches, fetchAppDetails, fetchNews } from "../core/api";
import { debugLog, warn } from "../core/debug";
import type { ApiFailure } from "../core/errors";
import { getShortcuts, type ShortcutInfo } from "../core/library";
import { loadAchievementsFor, resolveShortcut, type AchievementView } from "../core/resolve";
import { takeSelection, takeTab } from "../core/selection";
import { parseAppIdInput, type Mapping, type NewsItem } from "../core/steam";
import { loadMapping, saveMapping } from "../core/store";
import type { UiStrings } from "../core/strings";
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
import { useUiStrings } from "../core/use-language";
import { useConfig, useMapping } from "../core/use-store";
import { AchievementsView } from "./achievements-view";
import { NewsList, UpdatesList } from "./news-list";

type Tab = "news" | "updates" | "achievements";

/** #9/#21: how long the page keeps retrying an unreadable library before saying so. */
const LIBRARY_RETRY_INTERVAL_MS = 1000;
const LIBRARY_RETRY_ATTEMPTS = 15;

const tabStyleBase: React.CSSProperties = {
    padding: "6px 12px",
    cursor: "pointer",
};

function isActivationKey(event: React.KeyboardEvent): boolean {
    return event.key === "Enter" || event.key === " " || event.key === "Spacebar";
}

/** #24: a real tab, focusable and announced with its selected state. */
function TabButton(props: { active: boolean; onClick: () => void; children: React.ReactNode }): JSX.Element {
    const activate = (): void => props.onClick();
    return (
        <Focusable
            role="tab"
            aria-selected={props.active}
            onActivate={activate}
            onClick={activate}
            onKeyDown={(event: React.KeyboardEvent<HTMLDivElement>) => {
                if (isActivationKey(event)) {
                    event.preventDefault();
                    activate();
                }
            }}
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

function mappingDescription(mapping: Mapping | null, autoResolve: boolean, ui: UiStrings): string {
    if (!mapping) {
        return autoResolve ? ui.mappingNoneAuto : ui.mappingNoneManual;
    }
    const verified =
        mapping.source === "store" ? (mapping.verified ? ui.mappingVerified : ui.mappingUnverified) : "";
    return ui.mappingSummary(mapping.name, mapping.steamAppId) + verified;
}

export function ShortcutNewsPage(): JSX.Element {
    const ui = useUiStrings();
    const config = useConfig();
    const mappingTable = useMapping();
    // #26: display-only config fields are read through this ref, so saving e.g.
    // showHiddenAchievements does not re-run the news/achievement loads.
    const configRef = useRef(config);
    configRef.current = config;

    // #9/#21: null means "Steam's library could not be read", which is not an
    // empty library. Only a proven [] may claim there are no shortcuts.
    const [shortcuts, setShortcuts] = useState<ShortcutInfo[] | null>(() => getShortcuts());
    const [libraryGaveUp, setLibraryGaveUp] = useState(false);
    const [libraryRetry, setLibraryRetry] = useState(0);
    // #21: an empty array is only *proven* empty once the collection store had time to fill.
    // A non-empty first read is proof on its own; anything else keeps the retry loop running
    // so the page never claims "no shortcuts" while Steam is still hydrating.
    const [librarySettled, setLibrarySettled] = useState(() => shortcuts !== null && shortcuts.length > 0);
    const [pendingSelection] = useState<number | null>(() => takeSelection());
    const [pendingTab] = useState<Tab | null>(() => takeTab());
    const [selected, setSelected] = useState<number | null>(null);
    const [tab, setTab] = useState<Tab>(() => pendingTab ?? "news");
    const [actionNotice, setActionNotice] = useState<string | null>(null);
    const [matchNotice, setMatchNotice] = useState<string | null>(null);

    const [news, setNews] = useState<NewsItem[]>([]);
    // #25: the AppID the items/error/loading belong to; rendering is keyed on it.
    const [newsOwner, setNewsOwner] = useState<number | null>(null);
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
        () => (shortcuts === null ? null : shortcuts.find((shortcut) => shortcut.appid === selected) ?? null),
        [shortcuts, selected],
    );
    const currentMapping = selected !== null ? mappingTable[String(selected)] ?? null : null;
    // #26: the news load depends on this AppID, not on the identity of the whole mapping table.
    const selectedSteamAppId = selectedShortcut ? mappingTable[String(selectedShortcut.appid)]?.steamAppId ?? null : null;

    // The collection store may still be filling when the page mounts. Retry until a
    // non-empty read proves the library, or until the window closes; only then may an
    // empty array be shown as "no shortcuts". An unknown (null) read keeps its own state.
    useEffect(() => {
        if (librarySettled) {
            setLibraryGaveUp(false);
            return (): void => undefined;
        }
        setLibraryGaveUp(false);
        let attempts = 0;
        let missing = shortcuts === null;
        const timer = setInterval(() => {
            attempts += 1;
            const list = getShortcuts();
            if (list !== null) {
                missing = false;
                setShortcuts(list);
                if (list.length > 0) {
                    clearInterval(timer);
                    setLibrarySettled(true);
                    // A "library could not be read" notice is no longer true.
                    setActionNotice(null);
                    return;
                }
            }
            if (attempts >= LIBRARY_RETRY_ATTEMPTS) {
                clearInterval(timer);
                setLibrarySettled(true);
                setLibraryGaveUp(missing && list === null);
            }
        }, LIBRARY_RETRY_INTERVAL_MS);
        return (): void => clearInterval(timer);
    }, [librarySettled, libraryRetry]);

    // Preselect the shortcut the card handed over, or the first one in the library.
    useEffect(() => {
        if (shortcuts === null || shortcuts.length === 0) {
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
            setNewsOwner(null);
            setNews([]);
            setNewsError(null);
            setNewsLoading(false);
            return (): void => {
                newsToken.current += 1;
            };
        }

        // #25: claim the AppID before the request so the previous game's items,
        // error and spinner can never render under this shortcut's header.
        setNewsOwner(selectedSteamAppId);
        setNews([]);
        setNewsError(null);

        if (selectedSteamAppId === null) {
            if (!config.autoResolve) {
                setNewsLoading(false);
                setMatchNotice(ui.noMatchYetNotice);
                return (): void => {
                    newsToken.current += 1;
                };
            }

            setNewsLoading(true);
            void (async () => {
                const resolved = await resolveShortcut(selectedShortcut, configRef.current);
                if (token !== newsToken.current) {
                    return;
                }
                if (!resolved) {
                    warn("no Steam match for", selectedShortcut.name);
                    setNewsLoading(false);
                    setMatchNotice(ui.noMatchFailedNotice);
                }
                // On success the mapping subscription re-runs this effect and fetches news.
            })();
            return (): void => {
                newsToken.current += 1;
            };
        }

        setNewsLoading(true);
        void (async () => {
            const result = await fetchNews(selectedSteamAppId, config.language);
            if (token !== newsToken.current) {
                return;
            }
            if (result.error) {
                setNewsError(result.error);
                setNewsLoading(false);
                return;
            }
            debugLog(selectedShortcut.name, "->", selectedSteamAppId, "news:", result.data.length);
            setNews(result.data);
            setNewsLoading(false);
        })();

        return (): void => {
            newsToken.current += 1;
        };
    }, [selectedShortcut, selectedSteamAppId, config.autoResolve, config.language, newsRefresh]);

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
                const view = await loadAchievementsFor(
                    currentMapping.steamAppId,
                    configRef.current,
                    currentMapping.appid,
                );
                if (token !== achievementsToken.current) {
                    return;
                }
                setAchievementView(view);
            } catch {
                if (token === achievementsToken.current) {
                    setActionNotice(ui.achievementsLoadFailedNotice);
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
    }, [tab, currentMapping, config.apiKey, config.language, config.readEmulatorStores, achievementsRefresh]);

    // #21: the empty and unknown branches render actionNotice, so a rescan always answers.
    const rescan = useCallback(() => {
        const list = getShortcuts();
        setShortcuts(list);
        setLibraryGaveUp(false);
        if (list === null) {
            // Unknown is not empty: keep the unknown state, restart the read and say so.
            setLibrarySettled(false);
            setActionNotice(ui.libraryUnknownBody);
            setLibraryRetry((value) => value + 1);
            return;
        }
        // The user asked for a read and it succeeded; an empty answer is now an answer.
        setLibrarySettled(true);
        setActionNotice(list.length === 0 ? ui.rescanEmpty : ui.rescanFound(list.length));
    }, [ui]);

    const refreshAll = useCallback(async () => {
        // #11: an explicit refresh must bypass the positive/negative HTTP caches.
        const cleared = await clearApiCaches();
        setActionNotice(cleared ? ui.refreshedNotice : ui.refreshFailedNotice);
        setNewsRefresh((value) => value + 1);
        setAchievementsRefresh((value) => value + 1);
    }, [ui]);

    const selectShortcut = useCallback((appid: number) => {
        setSelected(appid);
        // Drop the previous game's news on the spot, not one paint later.
        setNewsOwner(null);
        setNews([]);
        setNewsError(null);
        setNewsLoading(false);
        setMatchNotice(null);
        setActionNotice(null);
        setEditorOpen(false);
    }, []);

    const applyManual = useCallback(async () => {
        if (!selectedShortcut) {
            return;
        }

        const steamAppId = parseAppIdInput(manualValue);
        if (!steamAppId) {
            setActionNotice(ui.invalidAppId);
            return;
        }

        setManualBusy(true);
        const details = await fetchAppDetails(steamAppId, config.language);
        setManualBusy(false);

        let name = selectedShortcut.name;
        if (details.error) {
            setActionNotice(ui.manualVerifyFailed(steamAppId, ui.failureText(details.error)));
        } else if (!details.data) {
            // Age gates and region locks make appdetails answer success:false for
            // a perfectly valid AppID. The user typed it on purpose: keep it.
            setActionNotice(ui.manualGated(steamAppId));
        } else if (details.data.type !== "game") {
            setActionNotice(ui.manualNotGame(steamAppId, details.data.type));
            return;
        } else {
            name = details.data.name || name;
            setActionNotice(ui.manualMatched(name));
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
    }, [selectedShortcut, manualValue, config.language, mappingTable, ui]);

    const clearMapping = useCallback(() => {
        if (!selectedShortcut) {
            return;
        }
        const next: Record<string, Mapping> = { ...mappingTable };
        delete next[String(selectedShortcut.appid)];
        saveMapping(next);
        setEditorOpen(false);
        setActionNotice(ui.matchClearedNotice);
    }, [selectedShortcut, mappingTable, ui]);

    const toggleEditor = useCallback(() => {
        setEditorOpen((value) => {
            const next = !value;
            if (next) {
                setManualValue(currentMapping ? String(currentMapping.steamAppId) : "");
            }
            return next;
        });
    }, [currentMapping]);

    if (shortcuts === null) {
        return (
            <div style={{ padding: "24px", color: TEXT }}>
                <div style={{ ...panelStyle, maxWidth: "640px" }}>
                    {libraryGaveUp ? (
                        <>
                            <div style={{ color: HEADING, fontWeight: 600, marginBottom: 6 }}>
                                {ui.libraryUnknownTitle}
                            </div>
                            <div style={{ ...mutedStyle, marginBottom: 10 }}>{ui.libraryUnknownBody}</div>
                        </>
                    ) : (
                        <div style={{ marginBottom: 10 }}>
                            <LoadingLine text={ui.libraryLoading} />
                        </div>
                    )}
                    <DialogButton onClick={rescan}>{ui.rescan}</DialogButton>
                    {actionNotice ? (
                        <div style={{ color: MUTED, fontSize: "12px", marginTop: 10 }}>{actionNotice}</div>
                    ) : null}
                </div>
            </div>
        );
    }

    if (shortcuts.length === 0) {
        if (!librarySettled) {
            return (
                <div style={{ padding: "24px", color: TEXT }}>
                    <div style={{ ...panelStyle, maxWidth: "640px" }}>
                        <div style={{ marginBottom: 10 }}>
                            <LoadingLine text={ui.libraryLoading} />
                        </div>
                        <DialogButton onClick={rescan}>{ui.rescan}</DialogButton>
                        {actionNotice ? (
                            <div style={{ color: MUTED, fontSize: "12px", marginTop: 10 }}>{actionNotice}</div>
                        ) : null}
                    </div>
                </div>
            );
        }
        return (
            <div style={{ padding: "24px", color: TEXT }}>
                <div style={{ ...panelStyle, maxWidth: "640px" }}>
                    <div style={{ color: HEADING, fontWeight: 600, marginBottom: 6 }}>{ui.noShortcutsTitle}</div>
                    <div style={{ ...mutedStyle, marginBottom: 10 }}>{ui.noShortcutsBody}</div>
                    <DialogButton onClick={rescan}>{ui.rescan}</DialogButton>
                    {actionNotice ? (
                        <div style={{ color: MUTED, fontSize: "12px", marginTop: 10 }}>{actionNotice}</div>
                    ) : null}
                    {matchNotice ? (
                        <div style={{ color: MUTED, fontSize: "12px", marginTop: 6 }}>{matchNotice}</div>
                    ) : null}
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
                                {mapped ? mapped.name : ui.notLinkedToSteam}
                            </span>
                        </Focusable>
                    );
                })}
            </div>

            <div style={contentStyle}>
                <div style={{ display: "flex", alignItems: "center", gap: "12px", flexWrap: "wrap" }}>
                    <div style={{ flex: 1, minWidth: "200px" }}>
                        <div style={{ color: HEADING, fontSize: "18px", fontWeight: 600 }}>
                            {selectedShortcut ? selectedShortcut.name : ui.pluginTitle}
                        </div>
                        <div style={{ fontSize: "12px", color: MUTED }}>
                            {mappingDescription(currentMapping, config.autoResolve, ui)}
                        </div>
                    </div>
                    <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
                        <DialogButton onClick={() => void refreshAll()} disabled={newsLoading}>
                            {ui.refresh}
                        </DialogButton>
                        <DialogButton onClick={toggleEditor}>{ui.setAppId}</DialogButton>
                        <DialogButton onClick={rescan}>{ui.rescan}</DialogButton>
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
                            {manualBusy ? ui.checking : ui.apply}
                        </DialogButton>
                        <DialogButton onClick={clearMapping} disabled={!currentMapping}>
                            {ui.clearMatch}
                        </DialogButton>
                        <span style={{ fontSize: "12px", color: MUTED }}>{ui.setAppIdHint}</span>
                    </div>
                ) : null}

                <div role="tablist" aria-label={ui.pluginTitle} style={{ display: "flex", gap: "4px", borderBottom: DIVIDER }}>
                    <TabButton active={tab === "news"} onClick={() => setTab("news")}>
                        {ui.news}
                    </TabButton>
                    <TabButton active={tab === "updates"} onClick={() => setTab("updates")}>
                        {ui.updates}
                    </TabButton>
                    <TabButton active={tab === "achievements"} onClick={() => setTab("achievements")}>
                        {ui.achievements}
                    </TabButton>
                </div>

                {actionNotice || matchNotice ? (
                    <div style={{ color: MUTED, fontSize: "12px" }}>{actionNotice ?? matchNotice}</div>
                ) : null}

                {tab === "news" ? (
                    !currentMapping ? (
                        <div style={mutedStyle}>{ui.noMatchNewsEmpty}</div>
                    ) : newsOwner !== currentMapping.steamAppId ? (
                        // #25: the owner does not match yet: never show another game's news.
                        <LoadingLine text={ui.loadingNews} />
                    ) : (
                        <>
                            {newsLoading ? <LoadingLine text={ui.loadingNews} /> : null}
                            {!newsLoading && newsError ? (
                                <div style={{ ...errorStyle, display: "flex", gap: "8px", alignItems: "center", flexWrap: "wrap" }}>
                                    <div style={{ flex: 1, minWidth: "180px" }}>{ui.failureText(newsError)}</div>
                                    <DialogButton onClick={() => void refreshAll()}>{ui.retry}</DialogButton>
                                </div>
                            ) : null}
                            {!newsLoading && !newsError ? (
                                <NewsList items={news} big emptyText={ui.noNews} />
                            ) : null}
                        </>
                    )
                ) : null}

                {tab === "updates" ? (
                    !currentMapping ? (
                        <div style={mutedStyle}>{ui.noMatchNewsEmpty}</div>
                    ) : newsOwner !== currentMapping.steamAppId ? (
                        <LoadingLine text={ui.loadingUpdates} />
                    ) : (
                        <>
                            {newsLoading ? <LoadingLine text={ui.loadingUpdates} /> : null}
                            {!newsLoading && newsError ? (
                                <div style={{ ...errorStyle, display: "flex", gap: "8px", alignItems: "center", flexWrap: "wrap" }}>
                                    <div style={{ flex: 1, minWidth: "180px" }}>{ui.failureText(newsError)}</div>
                                    <DialogButton onClick={() => void refreshAll()}>{ui.retry}</DialogButton>
                                </div>
                            ) : null}
                            {!newsLoading && !newsError ? <UpdatesList items={news} emptyText={ui.noUpdates} /> : null}
                        </>
                    )
                ) : null}

                {tab === "achievements" ? (
                    !currentMapping ? (
                        <div style={panelStyle}>{ui.achievementsNeedMatch}</div>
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
                    {ui.footer}
                </div>
            </div>
        </div>
    );
}
