use serde::Deserialize;
use std::collections::HashMap;
use std::path::{Component, Path, PathBuf};
use std::sync::{Mutex, OnceLock, RwLock};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Config {
    pub enabled: bool,
    pub language: String,
    pub appid: String,
    pub steam_appid: String,
    #[serde(default)]
    pub appids: Vec<String>,
    pub game_name: String,
    /// Basename of the host exe this overlay may attach to. Empty means "any
    /// process", so an older overlay.json without the field keeps working.
    #[serde(default)]
    pub exe: String,
    pub sound: bool,
    pub volume: f32,
    pub position: String,
    /// Bumped by the panel's Test action; the watcher shows a toast when it rises.
    pub test_seq: u64,
    /// Draw in D3D12 games through D3D11On12. A diagnostic switch, on by default.
    pub dx12: bool,
    /// Draw in Vulkan games through the implicit layer. On by default.
    pub vulkan: bool,
    /// Absolute path of the emulator's `achievements.json`, written by the
    /// plugin. Empty (older installs) falls back to the loader's parent.
    #[serde(default)]
    pub schema_path: String,
}

impl Default for Config {
    fn default() -> Self {
        Self {
            enabled: true,
            language: "russian".into(),
            appid: String::new(),
            steam_appid: String::new(),
            appids: Vec::new(),
            game_name: "Shortcut".into(),
            exe: String::new(),
            sound: true,
            volume: 0.8,
            position: "bottom-right".into(),
            test_seq: 0,
            dx12: true,
            vulkan: true,
            schema_path: String::new(),
        }
    }
}

#[derive(Clone, Debug)]
pub struct Toast {
    pub title: String,
    pub description: String,
    pub game: String,
    pub icon: Option<PathBuf>,
    /// The achievement API name, kept so the icon can be resolved again at draw
    /// time when the first toast runs before the schema/cache is ready. Empty
    /// for the test toast.
    pub icon_name: String,
    /// Steam global unlock percentage is at or below 10, so the renderer may
    /// draw the rare treatment. Unknown rarity is never rare.
    pub rare: bool,
    pub created: Instant,
    pub duration: Duration,
}

#[derive(Clone, Debug, Deserialize)]
pub struct SchemaEntry {
    pub name: String,
    #[serde(default, alias = "displayName")]
    pub display_name: String,
    #[serde(default)]
    pub description: String,
    #[serde(default)]
    pub icon: String,
    #[serde(default)]
    pub icon_gray: String,
}

static CONFIG: OnceLock<RwLock<Config>> = OnceLock::new();
/// The config language, lowercased once when the config is published, so the
/// present path never clones the whole config to pick a caption.
static LANGUAGE: OnceLock<RwLock<String>> = OnceLock::new();
static MODULE_DIR: std::sync::RwLock<Option<PathBuf>> = std::sync::RwLock::new(None);
/// Tests that publish a config (and therefore set the module directory) must
/// hold this lock; the module directory is process-wide and the test harness
/// runs tests in parallel.
#[cfg(test)]
pub(crate) static MODULE_DIR_TEST_LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());
static TOASTS: Mutex<Vec<Toast>> = Mutex::new(Vec::new());
static SCHEMA: OnceLock<RwLock<HashMap<String, SchemaEntry>>> = OnceLock::new();
/// Titles/descriptions from `icons.json`, used when the emulator schema file is
/// missing (a SteamAutoCrack/GSE install does not always write one).
static MANIFEST_SCHEMA: OnceLock<RwLock<HashMap<String, SchemaEntry>>> = OnceLock::new();
static PERCENTAGES: OnceLock<RwLock<HashMap<String, f32>>> = OnceLock::new();

pub fn load_config(module_dir: Option<&Path>) {
    if let Ok(mut guard) = MODULE_DIR.write() {
        *guard = module_dir.map(|path| path.to_path_buf());
    }
    let mut config = Config::default();
    if let Some(dir) = module_dir {
        let path = dir.join("overlay.json");
        if let Ok(text) = std::fs::read_to_string(&path) {
            match serde_json::from_str::<Config>(&text) {
                Ok(parsed) => config = parsed,
                Err(error) => crate::log::write(&format!("config parse failed: {error}")),
            }
        } else {
            crate::log::write("config file missing, using defaults");
        }
        load_schema(dir, &config);
        load_percentages(dir);
    }
    publish(config);
}

pub fn reload_config() {
    let Some(dir) = module_dir() else { return };
    let path = dir.join("overlay.json");
    let Ok(text) = std::fs::read_to_string(&path) else { return };
    let Ok(config) = serde_json::from_str::<Config>(&text) else { return };
    publish(config);
}

impl Config {
    /// Every GSE save folder this game may write: the shortcut AppID, the real
    /// AppID and any extra IDs the plugin supplied.
    pub fn watch_ids(&self) -> Vec<String> {
        let mut ids = Vec::new();
        for id in std::iter::once(&self.appid)
            .chain(std::iter::once(&self.steam_appid))
            .chain(self.appids.iter())
        {
            let id = id.trim();
            if !id.is_empty() && !ids.iter().any(|existing| existing == id) {
                ids.push(id.to_string());
            }
        }
        ids
    }
}

pub fn config() -> Config {
    CONFIG
        .get()
        .and_then(|lock| lock.read().ok().map(|guard| guard.clone()))
        .unwrap_or_default()
}

/// Store the config and its lowercased language together: the present path
/// reads the language on every frame, the watcher reads the config.
fn publish(config: Config) {
    let language = config.language.to_lowercase();
    let lock = CONFIG.get_or_init(|| RwLock::new(Config::default()));
    if let Ok(mut guard) = lock.write() {
        *guard = config;
    }
    let language_lock = LANGUAGE.get_or_init(|| RwLock::new(String::new()));
    if let Ok(mut guard) = language_lock.write() {
        *guard = language;
    }
}

/// Run `f` with the cached lowercased language, without allocating. The
/// closure must not call back into this module: the read lock is held while it
/// runs.
pub fn with_language<R>(f: impl FnOnce(&str) -> R) -> R {
    match LANGUAGE.get().and_then(|lock| lock.read().ok()) {
        Some(guard) => f(&guard),
        None => f("russian"),
    }
}

/// Whether the D3D12 path is enabled, without cloning the config on every
/// present. The default (no config loaded yet) is on, matching `Config`.
pub fn dx12_enabled() -> bool {
    CONFIG
        .get()
        .and_then(|lock| lock.read().ok().map(|guard| guard.dx12))
        .unwrap_or(true)
}

pub fn module_dir() -> Option<PathBuf> {
    MODULE_DIR.read().ok().and_then(|value| value.clone())
}

/// Record which renderer actually drew a frame. The panel reads the file so it
/// can show the truth instead of guessing from the files next to the exe.
pub fn note_renderer(renderer: &str) {
    static WRITTEN: Mutex<Option<String>> = Mutex::new(None);
    let mut written = match WRITTEN.lock() {
        Ok(guard) => guard,
        Err(_) => return,
    };
    if written.as_deref() == Some(renderer) {
        return;
    }
    let Some(dir) = module_dir() else { return };
    let at = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|value| value.as_secs())
        .unwrap_or(0);
    let body = format!("{{\"renderer\":\"{renderer}\",\"at\":{at}}}");
    let path = dir.join("overlay-state.json");
    let tmp = dir.join("overlay-state.json.tmp");
    if std::fs::write(&tmp, body).is_ok() && std::fs::rename(&tmp, &path).is_ok() {
        *written = Some(renderer.to_string());
    }
}

fn schema_path_for(module_dir: &Path, configured: &str) -> PathBuf {
    let configured = configured.trim();
    if !configured.is_empty() {
        let path = PathBuf::from(configured);
        if path.is_file() {
            return path;
        }
    }
    module_dir
        .parent()
        .map(|p| p.join("achievements.json"))
        .unwrap_or_else(|| module_dir.join("achievements.json"))
}

fn load_schema(module_dir: &Path, config: &Config) {
    let path = schema_path_for(module_dir, &config.schema_path);
    let mut map = HashMap::new();
    if let Ok(text) = std::fs::read_to_string(&path) {
        if let Ok(entries) = serde_json::from_str::<Vec<SchemaEntry>>(&text) {
            for entry in entries {
                map.insert(entry.name.clone(), entry);
            }
        }
    }
    let lock = SCHEMA.get_or_init(|| RwLock::new(HashMap::new()));
    if let Ok(mut guard) = lock.write() {
        *guard = map;
    }
}

pub fn schema_entry(name: &str) -> Option<SchemaEntry> {
    let from_file = SCHEMA
        .get()
        .and_then(|lock| lock.read().ok().and_then(|guard| guard.get(name).cloned()));
    let from_manifest = MANIFEST_SCHEMA
        .get()
        .and_then(|lock| lock.read().ok().and_then(|guard| guard.get(name).cloned()));
    match (from_file, from_manifest) {
        (Some(mut entry), Some(fallback)) => {
            // The emulator schema owns the icon; the manifest fills a title the
            // file left empty.
            if entry.display_name.is_empty() {
                entry.display_name = fallback.display_name;
            }
            if entry.description.is_empty() {
                entry.description = fallback.description;
            }
            Some(entry)
        }
        (Some(entry), None) => Some(entry),
        (None, Some(fallback)) => Some(fallback),
        (None, None) => None,
    }
}

/// Load the achievement rarity map and the human titles from `icons.json`. The
/// watcher calls this again when the manifest changes during play, so a sync
/// needs no restart. The titles are the fallback for a game without
/// `steam_settings\achievements.json`.
pub fn load_percentages(module_dir: &Path) {
    let path = crate::icons::manifest_path_in(module_dir);
    let Ok(text) = std::fs::read_to_string(path) else { return };
    // The plugin writes the manifest in place, so a half-written file must not
    // wipe the rarity the overlay already knows: only valid JSON replaces it.
    if serde_json::from_str::<serde_json::Value>(&text).is_err() {
        crate::log::write("icons: manifest is not valid json, keeping rarity");
        return;
    }
    let map = crate::icons::percentages_from_manifest(&text);
    let lock = PERCENTAGES.get_or_init(|| RwLock::new(HashMap::new()));
    if let Ok(mut guard) = lock.write() {
        *guard = map;
    }

    // The same manifest carries the titles/descriptions the panel already knows.
    let names = crate::icons::names_from_manifest(&text);
    let schema_lock = MANIFEST_SCHEMA.get_or_init(|| RwLock::new(HashMap::new()));
    if let Ok(mut guard) = schema_lock.write() {
        *guard = names
            .into_iter()
            .map(|(name, (display_name, description))| {
                (
                    name.clone(),
                    SchemaEntry {
                        name,
                        display_name,
                        description,
                        icon: String::new(),
                        icon_gray: String::new(),
                    },
                )
            })
            .collect();
    }
}

/// Steam global unlock percentage for one achievement, when the manifest
/// carried a valid value. `None` means unknown, which is not rare.
pub fn percent_for(name: &str) -> Option<f32> {
    PERCENTAGES
        .get()
        .and_then(|lock| lock.read().ok().and_then(|guard| guard.get(name).copied()))
}

pub fn push_toast(toast: Toast) {
    // A panic elsewhere must not silently disable toasts: take the data back
    // out of a poisoned lock instead of dropping the toast.
    let mut toasts = match TOASTS.lock() {
        Ok(guard) => guard,
        Err(poisoned) => poisoned.into_inner(),
    };
    toasts.push(toast);
    while toasts.len() > 3 {
        toasts.remove(0);
    }
}

/// Drop toasts past their life plus the 250 ms exit grace.
fn prune(toasts: &mut Vec<Toast>, now: Instant) {
    toasts.retain(|toast| now.duration_since(toast.created) < toast.duration + Duration::from_millis(250));
}

pub fn active_toasts() -> Vec<Toast> {
    let now = Instant::now();
    let mut toasts = match TOASTS.lock() {
        Ok(guard) => guard,
        Err(poisoned) => poisoned.into_inner(),
    };
    prune(&mut toasts, now);
    // The first unlock can beat the schema/icon cache: retry a missing icon on
    // every frame so the toast gains its art as soon as it is resolvable.
    for toast in toasts.iter_mut() {
        if toast.icon.is_none() && !toast.icon_name.is_empty() {
            toast.icon = icon_for(&toast.icon_name);
        }
    }
    toasts.clone()
}

/// The per-present gate: prune expired toasts and answer whether any is still
/// on screen, without cloning the queue.
pub fn has_active_toasts() -> bool {
    let now = Instant::now();
    let mut toasts = match TOASTS.lock() {
        Ok(guard) => guard,
        Err(poisoned) => poisoned.into_inner(),
    };
    prune(&mut toasts, now);
    !toasts.is_empty()
}

/// Resolve an achievement icon inside the emulator's settings folder.
///
/// The icon name comes from `achievements.json`, which the emulator (or
/// anything that can write the store) controls, so it is untrusted: only a
/// plain relative path may leave this function. An absolute path, a drive or
/// UNC prefix, a `.`/`..` component, or a path that canonicalises outside
/// `settings` is refused and the caller falls back to the CDN cache.
fn icon_path_in(settings: &Path, icon: &str) -> Option<PathBuf> {
    let icon = icon.trim();
    if icon.is_empty() {
        return None;
    }
    let relative = Path::new(icon);
    if relative.is_absolute()
        || !relative
            .components()
            .all(|component| matches!(component, Component::Normal(_)))
    {
        log_rejected_icon(icon);
        return None;
    }
    let settings = std::fs::canonicalize(settings).ok()?;
    let candidate = std::fs::canonicalize(settings.join(relative)).ok()?;
    if !candidate.starts_with(&settings) {
        log_rejected_icon(icon);
        return None;
    }
    candidate.is_file().then_some(candidate)
}

/// One line per distinct refused icon, bounded so a store full of absolute
/// paths cannot flood `overlay.log`; a missing file stays silent and falls back
/// to the cache like before.
fn log_rejected_icon(icon: &str) {
    static LOGGED: Mutex<Vec<String>> = Mutex::new(Vec::new());
    let mut logged = match LOGGED.lock() {
        Ok(guard) => guard,
        Err(poisoned) => poisoned.into_inner(),
    };
    if logged.len() >= 8 || logged.iter().any(|seen| seen == icon) {
        return;
    }
    logged.push(icon.to_string());
    crate::log::write(&format!("icons: rejected path {icon:?}"));
}

pub fn icon_path(icon: &str) -> Option<PathBuf> {
    let module_dir = module_dir()?;
    let config = config();
    // A nested emulator keeps the schema under _Data\Plugins\x86_64; its
    // relative icon paths are relative to that folder, not to the loader.
    let schema = schema_path_for(&module_dir, &config.schema_path);
    let settings = schema
        .parent()
        .map(|path| path.to_path_buf())
        .or_else(|| module_dir.parent().map(|path| path.to_path_buf()))?;
    icon_path_in(&settings, icon)
}

/// The icon for one achievement: the emulator schema first, then the cache the
/// plugin/overlay filled from the Steam CDN.
pub fn icon_for(name: &str) -> Option<PathBuf> {
    if let Some(entry) = schema_entry(name) {
        let icon = if entry.icon.is_empty() {
            entry.icon_gray.as_str()
        } else {
            entry.icon.as_str()
        };
        if let Some(path) = icon_path(icon) {
            return Some(path);
        }
    }
    crate::icons::cached_icon(name)
}

/// The first achievement icon the loaded schema can resolve, for the test
/// toast; falls back to the downloaded cache.
pub fn sample_icon() -> Option<PathBuf> {
    if let Some(lock) = SCHEMA.get() {
        if let Ok(guard) = lock.read() {
            if let Some(path) = guard.values().find_map(|entry| {
                let icon = if entry.icon.is_empty() {
                    entry.icon_gray.as_str()
                } else {
                    entry.icon.as_str()
                };
                icon_path(icon)
            }) {
                return Some(path);
            }
        }
    }
    crate::icons::first_cached_icon()
}

/// Schema entries that already carry absolute icon URLs (Goldberg-style), so
/// the overlay can download them even without the plugin's manifest.
pub fn schema_icon_urls() -> Vec<(String, String)> {
    let mut result = Vec::new();
    let Some(lock) = SCHEMA.get() else { return result };
    let Ok(guard) = lock.read() else { return result };
    for (name, entry) in guard.iter() {
        let url = if entry.icon.starts_with("http") {
            entry.icon.as_str()
        } else {
            entry.icon_gray.as_str()
        };
        if url.starts_with("https://") || url.starts_with("http://") {
            result.push((name.clone(), url.to_string()));
        }
    }
    result
}

#[cfg(test)]
mod tests {
    use super::{icon_path_in, schema_path_for, Config};
    use std::fs;
    use std::path::{Path, PathBuf};

    /// A throwaway emulator settings folder with one real icon in it.
    fn temp_settings(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "shcut-news-icons-{}-{}",
            std::process::id(),
            name
        ));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(dir.join("icons")).unwrap();
        fs::write(dir.join("icons").join("a.png"), b"icon").unwrap();
        dir
    }

    #[test]
    fn the_configured_schema_path_wins_when_it_exists() {
        let dir = std::env::temp_dir().join(format!(
            "shcut-news-schema-{}-{}",
            std::process::id(),
            "configured"
        ));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        let schema = dir.join("achievements.json");
        fs::write(&schema, "[]").unwrap();

        let module = Path::new("C:/game/steam_settings/load_dlls");
        assert_eq!(schema_path_for(module, schema.to_str().unwrap()), schema);
        assert_eq!(
            schema_path_for(module, "C:/missing/achievements.json"),
            PathBuf::from("C:/game/steam_settings/achievements.json")
        );
        assert_eq!(
            schema_path_for(module, ""),
            PathBuf::from("C:/game/steam_settings/achievements.json")
        );
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn watch_ids_keeps_the_shortcut_and_real_appids_once() {
        let config: Config = serde_json::from_str(
            r#"{"appid":"3221911840","steamAppid":"3204330","appids":["686368","3204330"],"testSeq":4}"#,
        )
        .expect("config parses");
        assert_eq!(config.test_seq, 4);
        assert_eq!(config.watch_ids(), vec!["3221911840", "3204330", "686368"]);
    }

    #[test]
    fn a_missing_test_seq_defaults_to_zero() {
        let config: Config = serde_json::from_str(r#"{"appid":"1"}"#).expect("config parses");
        assert_eq!(config.test_seq, 0);
    }

    #[test]
    fn a_config_without_exe_still_parses() {
        let config: Config = serde_json::from_str(r#"{"appid":"3221911840","enabled":false}"#)
            .expect("config parses");
        assert!(config.exe.is_empty());
        assert!(!config.enabled);
    }

    #[test]
    fn the_host_exe_field_is_read() {
        let config: Config = serde_json::from_str(r#"{"exe":"SomeGame.exe"}"#).expect("config parses");
        assert_eq!(config.exe, "SomeGame.exe");
    }

    #[test]
    fn an_icon_inside_the_settings_folder_resolves() {
        let settings = temp_settings("plain");
        let path = icon_path_in(&settings, r"icons\a.png").expect("a plain relative icon resolves");
        assert!(path.is_file());
        assert!(path.ends_with(Path::new(r"icons\a.png")));
        let _ = fs::remove_dir_all(&settings);
    }

    #[test]
    fn an_icon_path_that_escapes_the_settings_folder_is_refused() {
        let settings = temp_settings("escape");
        // A real file next to the settings folder, so the escaping paths are
        // refused by the guard and not because `canonicalize` found nothing: a
        // `..` that reaches an existing file is the honest version of the case.
        let outside = settings.with_file_name(format!(
            "{}-outside.png",
            settings.file_name().unwrap().to_string_lossy()
        ));
        fs::write(&outside, b"outside").unwrap();
        let name = outside.file_name().unwrap().to_string_lossy().to_string();
        let absolute = outside.to_string_lossy().to_string();
        for icon in [
            format!(r"..\{name}"),
            format!(r"icons\..\..\{name}"),
            absolute,
            r"C:\Windows\notepad.exe".to_string(),
            "/etc/passwd".to_string(),
            r"\\server\share\x.png".to_string(),
        ] {
            assert_eq!(
                icon_path_in(&settings, &icon),
                None,
                "{icon} must not leave the settings folder"
            );
        }
        let _ = fs::remove_file(&outside);
        let _ = fs::remove_dir_all(&settings);
    }

    #[test]
    fn a_missing_icon_falls_back_without_resolving() {
        let settings = temp_settings("missing");
        assert_eq!(icon_path_in(&settings, r"icons\missing.png"), None);
        assert_eq!(icon_path_in(&settings, ""), None);
        let _ = fs::remove_dir_all(&settings);
    }

    #[test]
    fn the_present_gate_prunes_expired_toasts() {
        use super::{active_toasts, has_active_toasts, push_toast, Toast, TOASTS};
        use std::time::{Duration, Instant};

        let clear = || {
            if let Ok(mut toasts) = TOASTS.lock() {
                toasts.clear();
            }
        };
        clear();
        assert!(!has_active_toasts(), "an empty queue has nothing on screen");
        push_toast(Toast {
            title: "expired".into(),
            description: String::new(),
            game: String::new(),
            icon: None,
            icon_name: String::new(),
            rare: false,
            created: Instant::now() - Duration::from_secs(2),
            duration: Duration::ZERO,
        });
        assert!(!has_active_toasts(), "an expired toast is pruned");
        assert!(active_toasts().is_empty(), "the pruned queue is empty");
        push_toast(Toast {
            title: "live".into(),
            description: String::new(),
            game: String::new(),
            icon: None,
            icon_name: String::new(),
            rare: false,
            created: Instant::now(),
            duration: Duration::from_secs(6),
        });
        assert!(has_active_toasts(), "a live toast keeps the renderer awake");
        clear();
    }

    #[test]
    fn the_language_is_cached_lowercased_when_the_config_is_published() {
        use super::{load_config, reload_config, with_language};

        let _guard = super::MODULE_DIR_TEST_LOCK.lock().unwrap();
        let dir = std::env::temp_dir().join(format!(
            "shcut-news-language-{}",
            std::process::id()
        ));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("overlay.json"), r#"{"language":"English"}"#).unwrap();
        load_config(Some(&dir));
        assert_eq!(
            with_language(str::to_string),
            "english",
            "the cached language is lowercased"
        );
        fs::write(dir.join("overlay.json"), r#"{"language":"RU"}"#).unwrap();
        reload_config();
        assert_eq!(with_language(str::to_string), "ru");
        let _ = fs::remove_dir_all(&dir);
    }
}
