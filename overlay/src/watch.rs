use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use serde_json::Value;
use windows::core::PCWSTR;
use windows::Win32::Media::Audio::{PlaySoundW, SND_ASYNC, SND_FILENAME, SND_NODEFAULT};

use crate::state::{self, Config, Toast};

const POLL: Duration = Duration::from_millis(200);
const FRESH_SECONDS: u64 = 10 * 60;
const MAX_PER_TICK: usize = 5;
/// A backlog larger than this is a save import or a corrupted store, not a
/// burst of play; the overflow is dropped so the toast queue cannot be fed for
/// minutes.
const MAX_DEFERRED: usize = 64;
const DEDUPE_SECONDS: u64 = 3;

pub fn start(module_dir: Option<PathBuf>) {
    crate::icons::start_prefetch();
    let _ = std::thread::Builder::new()
        .name("shortcut-news-overlay-watch".into())
        .spawn(move || run(module_dir));
}

/// The watcher must outlive any single bad store or config file: a panic in the
/// loop restarts it instead of leaving the overlay silently dead.
fn run(module_dir: Option<PathBuf>) {
    loop {
        let dir = module_dir.clone();
        let outcome = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| watch_loop(dir)));
        match outcome {
            Ok(()) => crate::log::write("watch: loop returned, restarting"),
            Err(_) => crate::log::write("watch: loop panicked, restarting"),
        }
        std::thread::sleep(Duration::from_secs(1));
    }
}

fn watch_loop(module_dir: Option<PathBuf>) {
    crate::log::write("watch: started");
    // One snapshot, refreshed only when `overlay.json` changes: the old code
    // cloned the whole config five times a second just to read a few fields.
    let mut config = state::config();
    crate::log::write(&format!(
        "watch: config enabled={} ids={:?}",
        config.enabled,
        config.watch_ids()
    ));
    let mut baselines: HashMap<String, HashSet<String>> = HashMap::new();
    let mut primed: HashSet<String> = HashSet::new();
    // AppIDs whose store did not exist when the watcher first looked. A store
    // created later belongs to the session: its entries are news, not history.
    let mut absent: HashSet<String> = HashSet::new();
    let mut recently_shown: HashMap<String, u64> = HashMap::new();
    let mut chosen: HashMap<String, PathBuf> = HashMap::new();
    let mut last_test_seq = config.test_seq;
    let mut last_config_mtime = SystemTime::UNIX_EPOCH;
    let mut last_icons_mtime = SystemTime::UNIX_EPOCH;
    let mut icons_tick: u32 = 0;
    let mut retry_tick: u32 = 0;

    loop {
        std::thread::sleep(POLL);

        // The panel may write icons.json while the game is already running.
        // Re-check it every few seconds so the art is downloaded without a restart.
        icons_tick = icons_tick.wrapping_add(1);
        if icons_tick >= 25 {
            icons_tick = 0;
            if let Some(path) = crate::icons::manifest_path() {
                if let Ok(meta) = std::fs::metadata(&path) {
                    if let Ok(modified) = meta.modified() {
                        if modified != last_icons_mtime {
                            last_icons_mtime = modified;
                            crate::log::write("icons: manifest changed, refreshing cache");
                            crate::icons::start_prefetch();
                            if let Some(dir) = &module_dir {
                                state::load_percentages(dir);
                            }
                        }
                    }
                }
            }
        }

        // A failed or refused download must not wait for a restart: retry the
        // missing icons once a minute. start_prefetch() is a no-op while the
        // previous pass is still running.
        retry_tick = retry_tick.wrapping_add(1);
        if retry_tick >= 300 {
            retry_tick = 0;
            crate::icons::start_prefetch();
        }

        if let Some(dir) = &module_dir {
            let path = dir.join("overlay.json");            if let Ok(meta) = std::fs::metadata(&path) {
                if let Ok(modified) = meta.modified() {
                    if modified != last_config_mtime {
                        last_config_mtime = modified;
                        state::reload_config();
                        config = state::config();
                        crate::log::write(&format!(
                            "watch: config reloaded seq={}",
                            config.test_seq
                        ));
                    }
                }
            }
        }

        if !config.enabled {
            continue;
        }

        if config.test_seq != last_test_seq {
            // A rising sequence is a fresh Test request. A lower value is a
            // reinstall that reset the file, so it must not replay a toast.
            let requested = config.test_seq > last_test_seq;
            last_test_seq = config.test_seq;
            if requested {
                crate::log::write(&format!("watch: test notification seq={}", config.test_seq));
                let test_icon = state::sample_icon();
                crate::log::write(&format!(
                    "watch: test icon={}",
                    test_icon
                        .as_ref()
                        .map(|path| path.display().to_string())
                        .unwrap_or_else(|| "none".into())
                ));
                push(
                    "Test Achievement".into(),
                    "This is a test notification from Shortcut News.".into(),
                    config.game_name.clone(),
                    String::new(),
                    test_icon,
                    true,
                );
                play_sound(config.sound);
            }
            continue;
        }

        let ids = watch_ids(&config);
        if ids.is_empty() {
            continue;
        }
        let now = unix_now();
        let mut shown = false;
        for id in ids {
            let Some(path) = save_path(&id) else {
                absent.insert(id.clone());
                continue;
            };
            if chosen.get(&id) != Some(&path) {
                crate::log::write(&format!("watch: store {} -> {}", id, path.display()));
                chosen.insert(id.clone(), path.clone());
            }
            let Ok(text) = std::fs::read_to_string(&path) else { continue };
            let text = text.trim_start_matches('\u{feff}');
            let Ok(value) = serde_json::from_str::<Value>(text) else {
                crate::log::write(&format!("watch: bad json in {} ({})", id, path.display()));
                continue;
            };
            let Some(object) = value.as_object() else { continue };

            let mut earned = HashSet::new();
            let mut times: HashMap<String, u64> = HashMap::new();
            for (name, entry) in object {
                if entry.get("earned").and_then(Value::as_bool).unwrap_or(false) {
                    earned.insert(name.clone());
                    let time = entry.get("earned_time").and_then(Value::as_u64).unwrap_or(0);
                    times.insert(name.clone(), time);
                }
            }

            if !primed.contains(&id) {
                let store_was_absent = absent.contains(&id);
                let baseline = first_baseline(&earned, &times, store_was_absent, now, FRESH_SECONDS);
                let fresh = earned.len() - baseline.len();
                crate::log::write(&format!(
                    "watch: primed {} earned={} history={} fresh={}",
                    id,
                    earned.len(),
                    baseline.len(),
                    fresh
                ));
                baselines.insert(id.clone(), baseline);
                primed.insert(id.clone());
                absent.remove(&id);
                // Recent entries and a store that appeared mid-session are news:
                // fall through to the diff so the first unlock is not swallowed.
            }

            let previous = baselines.get(&id).cloned().unwrap_or_default();
            let earned_len = earned.len();
            let (fresh, baseline, dropped) = take_fresh(&previous, earned, MAX_PER_TICK);
            let deferred = earned_len - baseline.len();
            baselines.insert(id.clone(), baseline);
            if deferred > 0 {
                crate::log::write(&format!("watch: deferred {deferred} unlocks for {id}"));
            }
            if dropped > 0 {
                crate::log::write(&format!(
                    "watch: dropped {dropped} unlocks beyond the backlog cap"
                ));
            }
            if fresh.is_empty() {
                continue;
            }
            crate::log::write(&format!("watch: new {} {:?}", id, fresh));
            for name in fresh {
                let time = times.get(&name).copied().unwrap_or(0);
                if time > 0 && now > time && now - time > FRESH_SECONDS {
                    continue;
                }
                if let Some(stamp) = recently_shown.get(&name) {
                    if now.saturating_sub(*stamp) < DEDUPE_SECONDS {
                        continue;
                    }
                }
                recently_shown.insert(name.clone(), now);
                let entry = state::schema_entry(&name);
                let title = entry
                    .as_ref()
                    .map(|entry| entry.display_name.clone())
                    .filter(|value| !value.is_empty())
                    .unwrap_or_else(|| name.clone());
                let description = entry
                    .as_ref()
                    .map(|entry| entry.description.clone())
                    .unwrap_or_default();
                let icon = state::icon_for(&name);
                crate::log::write(&format!(
                    "watch: toast {} icon={}",
                    name,
                    icon.as_ref()
                        .map(|path| path.display().to_string())
                        .unwrap_or_else(|| "none".into())
                ));
                if icon.is_none() {
                    crate::icons::start_prefetch();
                }
                let rare = state::percent_for(&name).map(|percent| percent <= 10.0).unwrap_or(false);
                push(title, description, config.game_name.clone(), name.clone(), icon, rare);
                shown = true;
            }
        }
        if shown {
            play_sound(config.sound);
        }
    }
}

fn watch_ids(config: &Config) -> Vec<String> {
    config.watch_ids()
}

/// The baseline for the first successful read of a store: only entries that
/// are already history. A recent unlock, or any entry of a store that did not
/// exist when the watcher started, stays fresh so the normal diff toasts it.
/// This is what makes the first GSE/RUNE unlock visible when that unlock is
/// what created the store file.
fn first_baseline(
    earned: &HashSet<String>,
    times: &HashMap<String, u64>,
    store_was_absent: bool,
    now: u64,
    fresh_seconds: u64,
) -> HashSet<String> {
    let mut baseline = HashSet::new();
    for name in earned {
        let time = times.get(name).copied().unwrap_or(0);
        let recent = time > 0 && time <= now && now - time <= fresh_seconds;
        let unknown_new = time == 0 && store_was_absent;
        if !recent && !unknown_new {
            baseline.insert(name.clone());
        }
    }
    baseline
}

/// Split the newly earned names into the ones to show now and a baseline that
/// leaves the rest fresh for the next tick. A burst larger than `max` is
/// deferred, never dropped: the baseline only records what was shown. A
/// backlog beyond `MAX_DEFERRED` is dropped so a huge import cannot feed the
/// toast queue for minutes; `dropped` says how many.
fn take_fresh(
    previous: &HashSet<String>,
    earned: HashSet<String>,
    max: usize,
) -> (Vec<String>, HashSet<String>, usize) {
    let mut fresh: Vec<String> = earned.difference(previous).cloned().collect();
    fresh.sort();
    let deferred = fresh.split_off(fresh.len().min(max));
    let mut baseline = earned;
    let dropped = deferred.len().saturating_sub(MAX_DEFERRED);
    for name in &deferred[..deferred.len() - dropped] {
        baseline.remove(name);
    }
    (fresh, baseline, dropped)
}

fn push(
    title: String,
    description: String,
    game: String,
    icon_name: String,
    icon: Option<PathBuf>,
    rare: bool,
) {
    state::push_toast(Toast {
        title,
        description,
        game,
        icon,
        icon_name,
        rare,
        created: std::time::Instant::now(),
        duration: Duration::from_secs(6),
    });
}

/// The two Goldberg-family stores: gbe_fork and the original emulator keep
/// `achievements.json` in different folders. The newest file wins.
fn save_path(appid: &str) -> Option<PathBuf> {
    let appdata = std::env::var_os("APPDATA")?;
    let roots = ["GSE Saves", "Goldberg SteamEmu Saves"];
    let mut candidates: Vec<(SystemTime, PathBuf)> = Vec::new();
    for root in roots {
        let path = PathBuf::from(&appdata).join(root).join(appid).join("achievements.json");
        if let Ok(meta) = std::fs::metadata(&path) {
            if let Ok(modified) = meta.modified() {
                candidates.push((modified, path));
            }
        }
    }
    pick_newest(candidates)
}

fn pick_newest(candidates: Vec<(SystemTime, PathBuf)>) -> Option<PathBuf> {
    let mut best: Option<(SystemTime, PathBuf)> = None;
    for (time, path) in candidates {
        match &best {
            Some((best_time, _)) if *best_time >= time => {}
            _ => best = Some((time, path)),
        }
    }
    best.map(|(_, path)| path)
}

#[cfg(test)]
mod tests {
    use super::{first_baseline, pick_newest, resolve_sound, selected_sound, take_fresh};
    use std::collections::{HashMap, HashSet};
    use std::path::PathBuf;
    use std::time::{Duration, SystemTime};

    fn temp_root(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "shcut-news-sound-{}-{}",
            std::process::id(),
            name
        ));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(dir.join("sounds")).unwrap();
        dir
    }

    #[test]
    fn selected_sound_accepts_only_plain_wav_names() {
        assert_eq!(
            selected_sound(r#"{"selected":"mathwave.wav"}"#).as_deref(),
            Some("mathwave.wav")
        );
        assert_eq!(
            selected_sound(r#"{"selected":"  default.wav "}"#).as_deref(),
            Some("default.wav")
        );
        assert_eq!(selected_sound(r#"{"selected":"..\\evil.wav"}"#), None);
        assert_eq!(selected_sound(r#"{"selected":"C:\\temp\\x.wav"}"#), None);
        assert_eq!(selected_sound(r#"{"selected":"x.mp3"}"#), None);
        assert_eq!(selected_sound("{}"), None);
        assert_eq!(selected_sound("not json"), None);
    }

    #[test]
    fn resolve_sound_prefers_the_selection_then_default() {
        let root = temp_root("resolve");
        let sounds = root.join("sounds");
        std::fs::write(sounds.join("default.wav"), b"RIFF").unwrap();
        assert_eq!(resolve_sound(&root), Some(sounds.join("default.wav")));

        std::fs::write(sounds.join("mathwave.wav"), b"RIFF").unwrap();
        std::fs::write(root.join("sound.json"), r#"{"selected":"mathwave.wav"}"#).unwrap();
        assert_eq!(resolve_sound(&root), Some(sounds.join("mathwave.wav")));

        // A selection that no longer exists falls back instead of going silent.
        std::fs::write(root.join("sound.json"), r#"{"selected":"gone.wav"}"#).unwrap();
        assert_eq!(resolve_sound(&root), Some(sounds.join("default.wav")));

        // Neither the selection nor default.wav: no sound at all.
        std::fs::remove_file(sounds.join("default.wav")).unwrap();
        assert_eq!(resolve_sound(&root), None);
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn a_recent_first_unlock_is_not_history() {
        let earned: HashSet<String> = ["first".to_string()].into_iter().collect();
        let times = HashMap::from([("first".to_string(), 1_000u64)]);
        let baseline = first_baseline(&earned, &times, true, 1_000, 600);
        assert!(baseline.is_empty(), "the unlock that created the store is fresh");
        let (fresh, _, dropped) = take_fresh(&baseline, earned, 5);
        assert_eq!(fresh, vec!["first".to_string()]);
        assert_eq!(dropped, 0);
    }

    #[test]
    fn an_old_store_is_history_on_the_first_read() {
        let earned: HashSet<String> = ["old".to_string()].into_iter().collect();
        let times = HashMap::from([("old".to_string(), 100u64)]);
        let baseline = first_baseline(&earned, &times, false, 10_000, 600);
        assert_eq!(baseline.len(), 1);
        let (fresh, _, _) = take_fresh(&baseline, earned, 5);
        assert!(fresh.is_empty());
    }

    #[test]
    fn an_unknown_time_is_new_only_for_a_new_store() {
        let earned: HashSet<String> = ["zero".to_string()].into_iter().collect();
        let times = HashMap::from([("zero".to_string(), 0u64)]);
        assert!(first_baseline(&earned, &times, true, 10_000, 600).is_empty());
        assert_eq!(first_baseline(&earned, &times, false, 10_000, 600).len(), 1);
    }

    #[test]
    fn newest_achievement_store_wins() {
        let older = (SystemTime::UNIX_EPOCH + Duration::from_secs(1), PathBuf::from("gse"));
        let newer = (SystemTime::UNIX_EPOCH + Duration::from_secs(2), PathBuf::from("goldberg"));
        assert_eq!(pick_newest(vec![older, newer]).unwrap(), PathBuf::from("goldberg"));
        assert_eq!(pick_newest(Vec::new()), None);
    }

    #[test]
    fn a_burst_larger_than_the_tick_budget_is_deferred_not_dropped() {
        let previous: HashSet<String> = HashSet::new();
        let earned: HashSet<String> = (0..7).map(|index| format!("a{index}")).collect();
        let (first, baseline, dropped) = take_fresh(&previous, earned.clone(), 5);
        assert_eq!(first.len(), 5, "one tick shows at most the budget");
        assert_eq!(dropped, 0);
        assert_eq!(
            baseline.len(),
            5,
            "the baseline records only what was shown"
        );
        let (second, baseline, dropped) = take_fresh(&baseline, earned, 5);
        assert_eq!(second, vec!["a5".to_string(), "a6".to_string()]);
        assert_eq!(dropped, 0);
        assert_eq!(baseline.len(), 7, "the full set is the new baseline");
    }

    #[test]
    fn an_enormous_backlog_is_capped_and_reported() {
        let previous: HashSet<String> = HashSet::new();
        let earned: HashSet<String> = (0..100).map(|index| format!("a{index:03}")).collect();
        let (first, baseline, dropped) = take_fresh(&previous, earned, 5);
        assert_eq!(first.len(), 5);
        assert_eq!(dropped, 100 - 5 - 64, "the overflow is dropped, not queued");
        assert_eq!(baseline.len(), 5 + dropped, "the dropped names count as seen");
    }
}

/// The plugin's own data root (%APPDATA%\shcut-news), where the sound library
/// lives. The overlay keeps no copy next to itself: one file plays in every game.
fn data_root() -> Option<PathBuf> {
    let appdata = std::env::var_os("APPDATA")?;
    if appdata.is_empty() {
        return None;
    }
    Some(PathBuf::from(appdata).join("shcut-news"))
}

/// The `selected` field of sound.json, but only as a plain .wav file name: a
/// hand-edited file must not be able to point outside the sounds folder.
fn selected_sound(json: &str) -> Option<String> {
    let value: Value = serde_json::from_str(json).ok()?;
    let name = value.get("selected")?.as_str()?.trim();
    let file = Path::new(name).file_name()?.to_str()?;
    if file != name || !file.to_ascii_lowercase().ends_with(".wav") {
        return None;
    }
    Some(file.to_string())
}

/// The WAV to play: the selected preset, otherwise default.wav.
fn resolve_sound(root: &Path) -> Option<PathBuf> {
    let sounds = root.join("sounds");
    if let Ok(text) = std::fs::read_to_string(root.join("sound.json")) {
        if let Some(name) = selected_sound(&text) {
            let candidate = sounds.join(name);
            if candidate.is_file() {
                return Some(candidate);
            }
        }
    }
    let fallback = sounds.join("default.wav");
    fallback.is_file().then_some(fallback)
}

fn play_sound(enabled: bool) {
    if !enabled {
        return;
    }
    let Some(root) = data_root() else { return };
    let Some(path) = resolve_sound(&root) else { return };
    let wide: Vec<u16> = path.to_string_lossy().encode_utf16().chain(std::iter::once(0)).collect();
    unsafe {
        let _ = PlaySoundW(PCWSTR(wide.as_ptr()), None, SND_FILENAME | SND_ASYNC | SND_NODEFAULT);
    }
}

fn unix_now() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|duration| duration.as_secs()).unwrap_or(0)
}
