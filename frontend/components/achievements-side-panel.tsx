import { Focusable, Spinner } from "@steambrew/client";
import { useEffect, useMemo, useState } from "react";
import { formatDate } from "../core/format";
import { getAppName, isShortcut } from "../core/library";
import { openAchievementsPage } from "../core/navigation";
import { loadAchievementsFor, resolveShortcut } from "../core/resolve";
import type { AchievementView } from "../core/resolve";
import { currentAppId, subscribeToRoute } from "../core/router";
import { getSteamAchievementStyles } from "../core/steam-layout";
import type { Achievement, Mapping } from "../core/steam";
import { detectLanguage } from "../core/store";
import { achievementPanelStrings, sourceLabel, type AchievementPanelStrings } from "../core/strings";
import { useConfig, useMapping } from "../core/use-store";

const MAX_UNLOCKED_ICONS = 10;
const MAX_LOCKED_ICONS = 9;
const RARE_PERCENT = 10;

function cn(...values: Array<string | false | null | undefined>): string {
    return values.filter(Boolean).join(" ");
}

function isConcealed(achievement: Achievement, showHidden: boolean): boolean {
    return achievement.hidden && !achievement.unlocked && !showHidden;
}

function AchievementIcon(props: {
    achievement: Achievement;
    size: number;
    className?: string;
    showHidden: boolean;
    labels: AchievementPanelStrings;
}): JSX.Element {
    const { achievement, size, className, showHidden, labels } = props;
    const styles = getSteamAchievementStyles().icon;
    const source = achievement.unlocked ? achievement.icon : achievement.icongray;
    const concealed = isConcealed(achievement, showHidden);
    const title = concealed ? labels.hidden : achievement.displayName;

    return (
        <div
            className={cn(styles.AchievementIconWrapper, className)}
            title={title}
            style={{
                width: size,
                height: size,
                display: "inline-block",
                position: "relative",
                flexShrink: 0,
            }}
        >
            {source ? (
                <img
                    src={source}
                    alt=""
                    className={styles.Icon}
                    style={{ width: "100%", height: "100%", objectFit: "contain" }}
                />
            ) : (
                <div style={{ width: "100%", height: "100%", borderRadius: 2, background: "rgba(0,0,0,0.35)" }} />
            )}
        </div>
    );
}

function IconStrip(props: {
    achievements: Achievement[];
    limit: number;
    locked: boolean;
    showHidden: boolean;
    labels: AchievementPanelStrings;
}): JSX.Element | null {
    const { achievements, limit, locked, showHidden, labels } = props;
    if (achievements.length === 0) {
        return null;
    }

    const styles = getSteamAchievementStyles().achievement;
    const visible = achievements.slice(0, limit);
    const remaining = achievements.length - visible.length;

    return (
        <div className={styles.IconRow} style={!styles.IconRow ? { display: "flex", flexWrap: "wrap", gap: 4 } : undefined}>
            {visible.map((achievement) => (
                <AchievementIcon
                    key={achievement.apiname}
                    achievement={achievement}
                    size={32}
                    showHidden={showHidden}
                    labels={labels}
                    className={cn(locked && styles.NotAchieved)}
                />
            ))}
            {remaining > 0 ? (
                <div
                    className={cn(styles.Remainder, locked && styles.NotAchieved)}
                    style={{ width: 32, height: 32, display: "flex", alignItems: "center", justifyContent: "center" }}
                >
                    <span
                        className={styles.RemainderText}
                        style={{ lineHeight: "32px", ...(styles.RemainderText ? {} : { color: "#fff", fontSize: 13 }) }}
                    >
                        +{remaining}
                    </span>
                </div>
            ) : null}
        </div>
    );
}

function Section(props: {
    strings: AchievementPanelStrings;
    children: JSX.Element;
}): JSX.Element {
    const styles = getSteamAchievementStyles();
    const section = styles.section;
    const header = styles.header;
    const fallbackSection = !section.AppDetailsSection;
    const fallbackHeader = !header.SectionHeader;

    return (
        <div
            className={cn(section.AppDetailsSection, "shortcut-news-achievements-side")}
            style={
                fallbackSection
                    ? {
                          marginBottom: 12,
                          padding: 12,
                          background: "rgba(0,0,0,0.2)",
                          border: "1px solid rgba(255,255,255,0.1)",
                          borderRadius: 4,
                          color: "#b8b6b4",
                      }
                    : undefined
            }
        >
            <div
                className={cn(header.SectionHeader, header.PadLeft)}
                style={
                    fallbackHeader
                        ? { color: "#8f98a0", fontSize: 11, fontWeight: 600, letterSpacing: "0.08em", marginBottom: 8 }
                        : undefined
                }
            >
                <div className={header.Label}>
                    <div className={header.LabelText}>{props.strings.title}</div>
                </div>
            </div>
            <div
                className={cn(
                    section.AppDetailsSectionContainer,
                    section.AppDetailsSectionHasLabel,
                    section.RightColumnSection,
                )}
                style={!section.RightColumnSection ? { padding: 0 } : undefined}
            >
                <div className={section.Body} style={!section.Body ? { padding: 10 } : undefined}>
                    {props.children}
                </div>
            </div>
        </div>
    );
}

/**
 * The right-column achievements panel, shaped like Steam's own section:
 * summary/progress, one featured unlock, icon rows and a link to the full page.
 * It borrows Steam's CSS modules when available and falls back to a plain panel.
 */
export function AchievementsSidePanel(): JSX.Element | null {
    const config = useConfig();
    const mappingTable = useMapping();
    const [appid, setAppid] = useState<number | null>(() => currentAppId());
    const [view, setView] = useState<AchievementView | null>(null);
    const [loading, setLoading] = useState(false);
    const [fatal, setFatal] = useState(false);
    const [refresh, setRefresh] = useState(0);

    useEffect(() => subscribeToRoute(setAppid), []);

    const storedMapping: Mapping | null = appid !== null ? mappingTable[String(appid)] ?? null : null;
    const steamAppId = storedMapping ? storedMapping.steamAppId : null;

    useEffect(() => {
        if (appid === null || !isShortcut(appid)) {
            setView(null);
            setLoading(false);
            setFatal(false);
            return (): void => undefined;
        }

        let cancelled = false;
        const stored = mappingTable[String(appid)] ?? null;
        setView(null);
        setFatal(false);

        if (!stored) {
            setLoading(true);
            void (async () => {
                try {
                    const resolved = await resolveShortcut({ appid, name: getAppName(appid) }, config);
                    if (!cancelled && !resolved) {
                        setLoading(false);
                    }
                } catch {
                    if (!cancelled) {
                        setFatal(true);
                        setLoading(false);
                    }
                }
            })();
            return (): void => {
                cancelled = true;
            };
        }

        setLoading(true);
        void (async () => {
            try {
                const loaded = await loadAchievementsFor(stored.steamAppId, config);
                if (!cancelled) {
                    setView(loaded);
                    setLoading(false);
                }
            } catch {
                if (!cancelled) {
                    setFatal(true);
                    setLoading(false);
                }
            }
        })();

        return (): void => {
            cancelled = true;
        };
    }, [appid, config, mappingTable, steamAppId, refresh]);

    // Panel labels follow the Steam client language, not the API language setting.
    const strings = useMemo(() => achievementPanelStrings(detectLanguage()), []);

    if (appid === null || !isShortcut(appid) || !storedMapping) {
        return null;
    }

    const styles = getSteamAchievementStyles();
    const achievementStyles = styles.achievement;

    const retry = (): void => setRefresh((value) => value + 1);
    const openAll = (): void => openAchievementsPage(appid);

    if (loading && !view) {
        return (
            <Section strings={strings}>
                <div style={{ display: "flex", alignItems: "center", gap: 8, color: "#8f98a0", fontSize: 12 }}>
                    <Spinner style={{ width: 16, height: 16 }} /> {strings.loading}
                </div>
            </Section>
        );
    }

    if (fatal || (!view && !loading)) {
        return (
            <Section strings={strings}>
                <div style={{ display: "flex", alignItems: "center", gap: 8, color: "#8f98a0", fontSize: 12 }}>
                    <span style={{ flex: 1 }}>{strings.error}</span>
                    <Focusable className={achievementStyles.Clickable} onActivate={retry} onClick={retry}>
                        <span className={achievementStyles.Desc}>{strings.retry}</span>
                    </Focusable>
                </div>
            </Section>
        );
    }

    if (!view) {
        return null;
    }

    if (!view.hasApiKey) {
        return (
            <Section strings={strings}>
                <div style={{ display: "flex", alignItems: "center", gap: 8, color: "#8f98a0", fontSize: 12 }}>
                    <span style={{ flex: 1 }}>{strings.noKey}</span>
                </div>
            </Section>
        );
    }

    const total = view.achievements.length;
    if (total === 0) {
        if (view.listError) {
            return (
                <Section strings={strings}>
                    <div style={{ display: "flex", alignItems: "center", gap: 8, color: "#8f98a0", fontSize: 12 }}>
                        <span style={{ flex: 1 }}>{strings.error}</span>
                        <Focusable className={achievementStyles.Clickable} onActivate={retry} onClick={retry}>
                            <span className={achievementStyles.Desc}>{strings.retry}</span>
                        </Focusable>
                    </div>
                </Section>
            );
        }
        return null;
    }

    const unlocked = view.achievements.filter((achievement) => achievement.unlocked);
    const locked = view.achievements.filter((achievement) => !achievement.unlocked);
    const source = view.progressSource;
    const percent = Math.max(0, Math.min(100, Math.round((unlocked.length / total) * 100)));
    const rare = unlocked.filter(
        (achievement) => achievement.globalPercent !== undefined && achievement.globalPercent <= RARE_PERCENT,
    ).length;
    const featured = unlocked.length === 2 ? unlocked.slice(0, 2) : unlocked.slice(0, 1);
    const remainingUnlocked = unlocked.slice(featured.length);

    return (
        <Section strings={strings}>
            <>
                <div
                    className={achievementStyles.HighlightDiv}
                    style={!achievementStyles.HighlightDiv ? { display: "flex", flexDirection: "column" } : undefined}
                >
                    {source !== null ? (
                        <div className={achievementStyles.UnlockedLabel} style={!achievementStyles.UnlockedLabel ? { color: "#ccc" } : undefined}>
                            <span>
                                {unlocked.length === total
                                    ? strings.allUnlocked(total)
                                    : strings.unlocked(unlocked.length, total, percent)}
                            </span>
                            {unlocked.length < total ? (
                                <span className={achievementStyles.UnlockedLabelPercent} style={!achievementStyles.UnlockedLabelPercent ? { color: "#888" } : undefined}>
                                    {" (" + percent + "%)"}
                                </span>
                            ) : null}
                        </div>
                    ) : (
                        <div style={{ color: "#808eaa", fontSize: 12 }}>{strings.listOnly}</div>
                    )}

                    {source !== null ? (
                        <div className={achievementStyles.ProgressRow} style={!achievementStyles.ProgressRow ? { display: "flex", gap: 8, alignItems: "center" } : undefined}>
                            <div
                                className={achievementStyles.ProgressBar}
                                style={!achievementStyles.ProgressBar ? { flex: 1, height: 4, background: "#000" } : undefined}
                            >
                                <div
                                    className={achievementStyles.AchievementProgress}
                                    style={{
                                        width: percent + "%",
                                        height: "100%",
                                        ...(achievementStyles.AchievementProgress ? {} : { background: "#808eaa" }),
                                    }}
                                />
                            </div>
                            {rare > 0 ? (
                                <span className={achievementStyles.RareLabel} style={!achievementStyles.RareLabel ? { color: "#e4a74a" } : undefined}>
                                    {strings.rare(rare)}
                                </span>
                            ) : null}
                        </div>
                    ) : null}

                    {source === "emulator" && view.localStore ? (
                        <div style={{ color: "#e4a74a", fontSize: 11, marginTop: 4 }}>
                            {strings.local(sourceLabel(view.localStore.source))}
                        </div>
                    ) : null}
                </div>

                {featured.map((achievement) => (
                    <Focusable
                        key={achievement.apiname}
                        role="link"
                        onActivate={openAll}
                        onClick={openAll}
                        className={cn(achievementStyles.Featured, achievementStyles.RightAchievementSection, achievementStyles.Clickable)}
                        style={!achievementStyles.Featured ? { display: "flex", alignItems: "center", gap: 8, marginBottom: 8 } : undefined}
                    >
                        <AchievementIcon
                            achievement={achievement}
                            size={48}
                            showHidden={config.showHiddenAchievements}
                            labels={strings}
                            className={achievementStyles.Icon}
                        />
                        <div className={achievementStyles.TextSection} style={!achievementStyles.TextSection ? { minWidth: 0 } : undefined}>
                            <div className={achievementStyles.Name} style={!achievementStyles.Name ? { color: "#fff", fontSize: 14 } : undefined}>
                                {isConcealed(achievement, config.showHiddenAchievements)
                                    ? strings.hidden
                                    : achievement.displayName}
                            </div>
                            <div className={achievementStyles.Desc} style={!achievementStyles.Desc ? { color: "#8f98a0", fontSize: 12 } : undefined}>
                                {isConcealed(achievement, config.showHiddenAchievements)
                                    ? ""
                                    : achievement.description}
                            </div>
                            {achievement.unlockTime ? (
                                <div className={achievementStyles.Stats} style={!achievementStyles.Stats ? { color: "#717070", fontSize: 11 } : undefined}>
                                    {strings.unlockedOn(formatDate(achievement.unlockTime))}
                                </div>
                            ) : null}
                        </div>
                    </Focusable>
                ))}

                {remainingUnlocked.length > 0 ? (
                    <IconStrip
                        achievements={remainingUnlocked}
                        limit={MAX_UNLOCKED_ICONS}
                        locked={false}
                        showHidden={config.showHiddenAchievements}
                        labels={strings}
                    />
                ) : null}

                {locked.length > 0 ? (
                    <div
                        className={cn(
                            achievementStyles.UnachievedSection,
                            featured.length > 0 && achievementStyles.ShowDivider,
                        )}
                        style={!achievementStyles.UnachievedSection ? { marginTop: 8 } : undefined}
                    >
                        <div className={achievementStyles.Label} style={!achievementStyles.Label ? { color: "#8c8d8d", fontSize: 12, marginBottom: 6 } : undefined}>
                            {strings.locked}
                        </div>
                        <IconStrip
                            achievements={locked}
                            limit={MAX_LOCKED_ICONS}
                            locked
                            showHidden={config.showHiddenAchievements}
                            labels={strings}
                        />
                    </div>
                ) : null}

                <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 8 }}>
                    <Focusable
                        className={achievementStyles.Clickable}
                        onActivate={openAll}
                        onClick={openAll}
                        style={{ cursor: "pointer" }}
                    >
                        <span
                            className={achievementStyles.Desc}
                            style={!achievementStyles.Desc ? { color: "#66c0f4", fontSize: 12 } : undefined}
                        >
                            {strings.viewAll}
                        </span>
                    </Focusable>
                </div>
            </>
        </Section>
    );
}
