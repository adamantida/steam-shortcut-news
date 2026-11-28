import { DialogButton, Focusable, Spinner, TextField } from "@steambrew/client";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AchievementsView } from "./achievements";
import { buildAchievements } from "./achievements-model";
import {
    fetchContext,
    fetchGlobalPercentages,
    fetchNews,
    fetchOwnedGames,
    fetchPlayerStats,
    fetchSchema,
    searchStore,
    type OwnedGame,
} from "./api";
import { getShortcuts, type ShortcutInfo } from "./library";
import { NewsList, UpdatesList } from "./news";
import {
    normalizeName,
    pickBestMatch,
    type Achievement,
    type Context,
    type Mapping,
    type NewsItem,
} from "./steam";
import { loadConfig, loadMapping, saveMapping, type Config } from "./store";

type Tab = "news" | "updates" | "achievements";

const pageStyle: React.CSSProperties = {
    display: "flex",
    height: "100%",
    minHeight: 0,
    color: "#b8b6b4",
    padding: "16px",
    boxSizing: "border-box",
    gap: "16px",
};

const sidebarStyle: React.CSSProperties = {
    width: "260px",
    flexShrink: 0,
    overflowY: "auto",
    borderRight: "1px solid rgba(255,255,255,0.1)",
    paddingRight: "8px",
    display: "flex",
    flexDirection: "column",
    gap: "2px",
};

const contentStyle: React.CSSProperties = {
    flex: 1,
    minWidth: 0,
    display: "flex",
    flexDirection: "column",
    gap: "12px",
    overflowY: "auto",
};

function extractAppId(value: string): number | null {
    const match = value.match(/(\d{3,})/);
    if (!match) {
        return null;
    }
    const parsed = Number(match[1]);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

function TabButton(props: { active: boolean; onClick: () => void; children: React.ReactNode }): JSX.Element {
    return (
        <Focusable
            onActivate={props.onClick}
            onClick={props.onClick}
            style={{
                padding: "6px 12px",
                cursor: "pointer",
                color: props.active ? "#ffffff" : "#8f98a0",
                borderBottom: props.active ? "2px solid #66c0f4" : "2px solid transparent",
                fontWeight: props.active ? 600 : 400,
            }}
        >
            {props.children}
        </Focusable>
    );
}

export function ShortcutNewsPage(): JSX.Element {
    const [shortcuts] = useState<ShortcutInfo[]>(() => getShortcuts());
    const [selected, setSelected] = useState<number | null>(null);
    const [config] = useState<Config>(() => loadConfig());
    const [mapping, setMapping] = useState<Record<string, Mapping>>(() => loadMapping());
    const [context, setContext] = useState<Context | null>(null);
    const [news, setNews] = useState<NewsItem[]>([]);
    const [loading, setLoading] = useState(false);
    const [notice, setNotice] = useState<string | null>(null);
    const [tab, setTab] = useState<Tab>("news");
    const [editorOpen, setEditorOpen] = useState(false);
    const [manualValue, setManualValue] = useState("");
    const [achievements, setAchievements] = useState<Achievement[]>([]);
    const [achievementsLoading, setAchievementsLoading] = useState(false);
    const [achievementsError, setAchievementsError] = useState<string | null>(null);

    const ownedRef = useRef<OwnedGame[] | null | undefined>(undefined);
    const requestRef = useRef(0);

    useEffect(() => {
        void fetchContext().then(setContext);
    }, []);

    useEffect(() => {
        console.log("[shortcut-news] non-Steam shortcuts found:", shortcuts.length);
    }, [shortcuts]);

    useEffect(() => {
        if (selected === null && shortcuts.length > 0) {
            setSelected(shortcuts[0].appid);
        }
    }, [selected, shortcuts]);

    const selectedShortcut = useMemo(
        () => shortcuts.find((shortcut) => shortcut.appid === selected) ?? null,
        [shortcuts, selected],
    );

    const currentMapping = selected !== null ? mapping[String(selected)] : undefined;

    const persist = useCallback((appid: number, value: Mapping | null) => {
        setMapping((previous) => {
            const next = { ...previous };
            if (value) {
                next[String(appid)] = value;
            } else {
                delete next[String(appid)];
            }
            saveMapping(next);
            return next;
        });
    }, []);

    const loadOwned = useCallback(async (): Promise<OwnedGame[] | null> => {
        if (ownedRef.current !== undefined) {
            return ownedRef.current;
        }
        if (!config.apiKey || !context?.steamid64) {
            ownedRef.current = null;
            return null;
        }
        const owned = await fetchOwnedGames(config.apiKey, context.steamid64);
        ownedRef.current = owned.length > 0 ? owned : null;
        return ownedRef.current;
    }, [config.apiKey, context]);

    /** Map a shortcut name to a Steam AppID: manual first, then owned games, then the store search. */
    const resolve = useCallback(
        async (shortcut: ShortcutInfo): Promise<Mapping | null> => {
            const cached = mapping[String(shortcut.appid)];
            if (cached) {
                return cached;
            }
            if (!config.autoResolve) {
                return null;
            }

            const owned = await loadOwned();
            if (owned) {
                const wanted = normalizeName(shortcut.name);
                const match = owned.find((game) => normalizeName(game.name) === wanted);
                if (match) {
                    const value: Mapping = {
                        appid: shortcut.appid,
                        steamAppId: match.appid,
                        name: match.name,
                        source: "owned",
                        confirmed: true,
                    };
                    persist(shortcut.appid, value);
                    return value;
                }
            }

            const items = await searchStore(shortcut.name, config.language);
            const best = pickBestMatch(shortcut.name, items);
            if (!best) {
                return null;
            }

            const value: Mapping = {
                appid: shortcut.appid,
                steamAppId: best.id,
                name: best.name,
                source: "store",
                confirmed: false,
            };
            persist(shortcut.appid, value);
            return value;
        },
        [config.autoResolve, config.language, loadOwned, mapping, persist],
    );

    const refresh = useCallback(
        async (shortcut: ShortcutInfo) => {
            const request = requestRef.current + 1;
            requestRef.current = request;

            setLoading(true);
            setNotice(null);
            setNews([]);

            const resolved = await resolve(shortcut);
            if (requestRef.current !== request) {
                return;
            }
            if (!resolved) {
                console.warn("[shortcut-news] no Steam match for", shortcut.name);
                setLoading(false);
                setNotice("This game could not be found on Steam. Set the AppID by hand, or the store search may need a different name.");
                return;
            }

            const items = await fetchNews(resolved.steamAppId, config.language);
            if (requestRef.current !== request) {
                return;
            }

            console.log("[shortcut-news]", shortcut.name, "->", resolved.steamAppId, "news:", items.length);
            setNews(items);
            setLoading(false);
            setNotice(items.length === 0 ? "Steam has no news for this game right now." : null);
        },
        [config.language, resolve],
    );

    const loadAchievements = useCallback(
        async (game: Mapping) => {
            setAchievementsLoading(true);
            setAchievementsError(null);

            const [schema, player, global] = await Promise.all([
                fetchSchema(config.apiKey, game.steamAppId, config.language),
                fetchPlayerStats(config.apiKey, game.steamAppId, context?.steamid64 ?? "", config.language),
                fetchGlobalPercentages(game.steamAppId),
            ]);

            const list = buildAchievements(schema, player, global);
            setAchievements(list);
            setAchievementsLoading(false);

            // A failed request and an empty achievement list are different things:
            // only the first one is an error the user can retry.
            if (config.apiKey && !schema) {
                setAchievementsError("Steam did not answer the achievements request. Check the key and try again.");
            }
        },
        [config.apiKey, config.language, context],
    );

    useEffect(() => {
        if (selectedShortcut) {
            void refresh(selectedShortcut);
        }
    }, [selectedShortcut, refresh]);

    useEffect(() => {
        if (tab !== "achievements" || !currentMapping) {
            return;
        }
        void loadAchievements(currentMapping);
    }, [tab, currentMapping, loadAchievements]);

    const applyManual = useCallback(() => {
        if (!selectedShortcut) {
            return;
        }
        const steamAppId = extractAppId(manualValue);
        if (!steamAppId) {
            setNotice("That does not look like an AppID or a store link.");
            return;
        }
        persist(selectedShortcut.appid, {
            appid: selectedShortcut.appid,
            steamAppId,
            name: selectedShortcut.name,
            source: "manual",
            confirmed: true,
        });
        setEditorOpen(false);
        setNotice(null);
        void refresh(selectedShortcut);
    }, [manualValue, persist, refresh, selectedShortcut]);

    const clearMapping = useCallback(() => {
        if (!selectedShortcut) {
            return;
        }
        persist(selectedShortcut.appid, null);
        setEditorOpen(false);
        setNotice(null);
        void refresh(selectedShortcut);
    }, [persist, refresh, selectedShortcut]);

    const isOwned = (steamAppId: number | undefined): boolean => {
        if (!steamAppId || !Array.isArray(ownedRef.current)) {
            return false;
        }
        return ownedRef.current.some((game) => game.appid === steamAppId);
    };

    if (shortcuts.length === 0) {
        return (
            <div style={{ padding: "24px", color: "#b8b6b4" }}>
                No non-Steam shortcuts in this library yet. Add one through Steam, then come back.
            </div>
        );
    }

    return (
        <div style={pageStyle}>
            <div style={sidebarStyle}>
                {shortcuts.map((shortcut) => {
                    const mapped = mapping[String(shortcut.appid)];
                    const active = shortcut.appid === selected;
                    return (
                        <Focusable
                            key={shortcut.appid}
                            onActivate={() => setSelected(shortcut.appid)}
                            onClick={() => setSelected(shortcut.appid)}
                            style={{
                                padding: "8px 10px",
                                borderRadius: "6px",
                                cursor: "pointer",
                                background: active ? "rgba(102,192,244,0.15)" : "transparent",
                                color: active ? "#ffffff" : "#b8b6b4",
                                display: "flex",
                                flexDirection: "column",
                                gap: "2px",
                            }}
                        >
                            <span style={{ fontWeight: active ? 600 : 400 }}>{shortcut.name}</span>
                            <span style={{ fontSize: "11px", color: mapped ? "#8f98a0" : "#6b6b6b" }}>
                                {mapped ? mapped.name : "not linked to Steam"}
                            </span>
                        </Focusable>
                    );
                })}
            </div>

            <div style={contentStyle}>
                <div style={{ display: "flex", alignItems: "center", gap: "12px", flexWrap: "wrap" }}>
                    <div style={{ flex: 1, minWidth: "200px" }}>
                        <div style={{ color: "#ffffff", fontSize: "18px", fontWeight: 600 }}>
                            {selectedShortcut?.name ?? ""}
                        </div>
                        <div style={{ fontSize: "12px", color: "#8f98a0" }}>
                            {currentMapping
                                ? `Steam: ${currentMapping.name} (AppID ${currentMapping.steamAppId})`
                                : "No Steam match yet"}
                        </div>
                    </div>
                    <DialogButton onClick={() => selectedShortcut && void refresh(selectedShortcut)}>Refresh</DialogButton>
                    <DialogButton
                        onClick={() => {
                            setEditorOpen((value) => !value);
                            setManualValue(currentMapping ? String(currentMapping.steamAppId) : "");
                        }}
                    >
                        Set AppID
                    </DialogButton>
                </div>

                {editorOpen && (
                    <div style={{ display: "flex", gap: "8px", alignItems: "center", flexWrap: "wrap" }}>
                        <div style={{ width: "260px" }}>
                            <TextField
                                value={manualValue}
                                onChange={(event: React.ChangeEvent<HTMLInputElement>) => setManualValue(event.currentTarget.value)}
                            />
                        </div>
                        <DialogButton onClick={applyManual}>Apply</DialogButton>
                        <DialogButton onClick={clearMapping}>Clear</DialogButton>
                        <span style={{ fontSize: "12px", color: "#8f98a0" }}>
                            AppID or a store link, for example 2054970
                        </span>
                    </div>
                )}

                <div style={{ display: "flex", gap: "4px", borderBottom: "1px solid rgba(255,255,255,0.1)" }}>
                    <TabButton active={tab === "news"} onClick={() => setTab("news")}>
                        News
                    </TabButton>
                    <TabButton active={tab === "updates"} onClick={() => setTab("updates")}>
                        Updates
                    </TabButton>
                    <TabButton active={tab === "achievements"} onClick={() => setTab("achievements")}>
                        Achievements
                    </TabButton>
                </div>

                {loading && (
                    <div style={{ display: "flex", gap: "8px", alignItems: "center", color: "#8f98a0" }}>
                        <Spinner style={{ width: "16px", height: "16px" }} /> Loading
                    </div>
                )}

                {!loading && notice && <div style={{ color: "#8f98a0" }}>{notice}</div>}

                {!loading && tab === "news" && news.length > 0 && (
                    <NewsList items={news} emptyText="No news for this game." />
                )}
                {!loading && tab === "updates" && <UpdatesList items={news} />}

                {!loading && tab === "achievements" && (
                    <AchievementsView
                        state={{
                            loading: achievementsLoading,
                            error: achievementsError,
                            hasApiKey: config.apiKey.length > 0,
                            owned: isOwned(currentMapping?.steamAppId),
                            achievements,
                        }}
                        showHidden={config.showHiddenAchievements}
                        onRefresh={() => {
                            if (currentMapping) {
                                void loadAchievements(currentMapping);
                            }
                        }}
                    />
                )}
            </div>
        </div>
    );
}
