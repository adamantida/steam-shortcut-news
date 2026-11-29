use std::collections::{HashMap, HashSet};
use std::path::PathBuf;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use serde_json::Value;
use windows::core::PCWSTR;
use windows::Win32::Media::Audio::{PlaySoundW, SND_ASYNC, SND_FILENAME, SND_NODEFAULT};

use crate::state::{self, Toast};

const POLL: Duration = Duration::from_millis(200);
const FRESH_SECONDS: u64 = 10 * 60;
const MAX_PER_TICK: usize = 5;

pub fn start(module_dir: Option<PathBuf>) {
    let _ = std::thread::Builder::new()
        .name("shortcut-news-overlay-watch".into())
        .spawn(move || run(module_dir));
}

fn run(module_dir: Option<PathBuf>) {
    let mut baseline: HashSet<String> = HashSet::new();
    let mut baseline_appid = String::new();
    let mut primed = false;
    let mut demo_done = false;
    let mut last_config_mtime = SystemTime::UNIX_EPOCH;

    loop {
        std::thread::sleep(POLL);

        if let Some(dir) = &module_dir {
            let path = dir.join("overlay.json");
            if let Ok(meta) = std::fs::metadata(&path) {
                if let Ok(modified) = meta.modified() {
                    if modified != last_config_mtime {
                        last_config_mtime = modified;
                        state::reload_config();
                    }
                }
            }
        }

        let config = state::config();
        if !config.enabled {
            continue;
        }

        if config.demo && !demo_done {
            demo_done = true;
            push(
                "Test Achievement".into(),
                "This is a test notification from Shortcut News.".into(),
                config.game_name.clone(),
                None,
            );
            play_sound(&module_dir);
            continue;
        }

        let appid = if config.appid.is_empty() {
            config.steam_appid.clone()
        } else {
            config.appid.clone()
        };
        if appid.is_empty() {
            continue;
        }

        if appid != baseline_appid {
            baseline_appid = appid.clone();
            baseline.clear();
            primed = false;
        }

        let Some(path) = save_path(&appid) else { continue };
        let Ok(text) = std::fs::read_to_string(&path) else { continue };
        let Ok(value) = serde_json::from_str::<Value>(&text) else { continue };
        let Some(object) = value.as_object() else { continue };

        let mut earned = HashSet::new();
        let mut times: HashMap<String, u64> = HashMap::new();
        for (name, entry) in object {
            if entry.get("earned").and_then(Value::as_bool).unwrap_or(false) {
                earned.insert(name.clone());
                let time = entry
                    .get("earned_time")
                    .and_then(Value::as_u64)
                    .unwrap_or(0);
                times.insert(name.clone(), time);
            }
        }

        if !primed {
            baseline = earned;
            primed = true;
            continue;
        }

        let mut fresh: Vec<String> = earned.difference(&baseline).cloned().collect();
        baseline = earned;
        if fresh.is_empty() || fresh.len() > MAX_PER_TICK {
            continue;
        }
        fresh.sort();
        let now = unix_now();
        let mut shown = false;
        for name in fresh {
            let time = times.get(&name).copied().unwrap_or(0);
            if time > 0 && now > time && now - time > FRESH_SECONDS {
                continue;
            }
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
            let icon = entry
                .as_ref()
                .and_then(|entry| {
                    let icon = if entry.icon.is_empty() {
                        entry.icon_gray.as_str()
                    } else {
                        entry.icon.as_str()
                    };
                    state::icon_path(icon)
                });
            push(title, description, config.game_name.clone(), icon);
            shown = true;
        }
        if shown {
            play_sound(&module_dir);
        }
    }
}

fn push(title: String, description: String, game: String, icon: Option<PathBuf>) {
    state::push_toast(Toast {
        title,
        description,
        game,
        icon,
        created: std::time::Instant::now(),
        duration: Duration::from_secs(5),
    });
}

fn save_path(appid: &str) -> Option<PathBuf> {
    let appdata = std::env::var_os("APPDATA")?;
    Some(
        PathBuf::from(appdata)
            .join("GSE Saves")
            .join(appid)
            .join("achievements.json"),
    )
}

fn play_sound(module_dir: &Option<PathBuf>) {
    let Some(dir) = module_dir else { return };
    let path = dir.join("notification.wav");
    if !path.is_file() {
        return;
    }
    let wide: Vec<u16> = path
        .to_string_lossy()
        .encode_utf16()
        .chain(std::iter::once(0))
        .collect();
    unsafe {
        let _ = PlaySoundW(
            PCWSTR(wide.as_ptr()),
            None,
            SND_FILENAME | SND_ASYNC | SND_NODEFAULT,
        );
    }
}

fn unix_now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_secs())
        .unwrap_or(0)
}
