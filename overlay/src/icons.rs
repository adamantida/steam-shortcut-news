//! Achievement art for the in-game toast.
//!
//! The plugin writes `icons.json` with Steam CDN URLs; this module downloads
//! the images once through WinINet (binary-safe) and caches them next to the
//! overlay. `state::icon_for` then resolves `<icons>/<apiname>.<ext>` without
//! any network call at toast time.

use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};

use serde::Deserialize;

const MANIFEST: &str = "icons.json";
const CACHE_DIR: &str = "icons";
const MAX_ICON_BYTES: usize = 1024 * 1024;
const MAX_ICONS: usize = 500;
const EXTENSIONS: [&str; 5] = [".png", ".jpg", ".jpeg", ".webp", ".gif"];

/// The only hosts the overlay will download from. The backend writes the
/// manifest, and this list keeps a modified manifest from becoming a general
/// purpose downloader inside the game process.
const HOSTS: [&str; 5] = [
    "shared.fastly.steamstatic.com",
    "cdn.akamai.steamstatic.com",
    "cdn.cloudflare.steamstatic.com",
    "media.steampowered.com",
    "steamcdn-a.akamaihd.net",
];

#[derive(Deserialize, Default)]
struct Manifest {
    #[serde(default)]
    icons: HashMap<String, Entry>,
}

#[derive(Deserialize, Default)]
struct Entry {
    #[serde(default)]
    icon: String,
    #[serde(default)]
    gray: String,
    /// Steam global unlock percentage, when the plugin supplied one. Older
    /// manifests have no field; a malformed value only drops that entry.
    #[serde(default, deserialize_with = "loose_percent")]
    percent: Option<f32>,
    /// Human title/description the panel already knows from the Steam schema.
    /// Older manifests have neither, so a missing one is not an error.
    #[serde(default, alias = "displayName")]
    display_name: String,
    #[serde(default)]
    description: String,
}

/// Read a percentage leniently: a string, NaN, an out-of-range number or any
/// other wrong type becomes `None` instead of failing the whole manifest, so
/// one bad value cannot hide every icon or percentage around it.
fn loose_percent<'de, D>(deserializer: D) -> Result<Option<f32>, D::Error>
where
    D: serde::Deserializer<'de>,
{
    let value = serde_json::Value::deserialize(deserializer)?;
    Ok(value.as_f64().and_then(|value| {
        let value = value as f32;
        if value.is_finite() && (0.0..=100.0).contains(&value) {
            Some(value)
        } else {
            None
        }
    }))
}

/// Name -> global unlock percentage from an `icons.json` manifest. Entries
/// without a usable percentage are skipped, and a malformed manifest yields an
/// empty map; the caller decides whether to replace what it already has.
pub fn percentages_from_manifest(text: &str) -> HashMap<String, f32> {
    let Ok(manifest) = serde_json::from_str::<Manifest>(text) else {
        return HashMap::new();
    };
    manifest
        .icons
        .into_iter()
        .filter_map(|(name, entry)| entry.percent.map(|percent| (name, percent)))
        .collect()
}

/// Human title/description per achievement from the same manifest. The overlay
/// prefers the emulator schema and falls back to this, so a game without
/// `steam_settings\achievements.json` still gets a real toast title.
pub fn names_from_manifest(text: &str) -> HashMap<String, (String, String)> {
    let Ok(manifest) = serde_json::from_str::<Manifest>(text) else {
        return HashMap::new();
    };
    manifest
        .icons
        .into_iter()
        .filter_map(|(name, entry)| {
            if entry.display_name.is_empty() && entry.description.is_empty() {
                None
            } else {
                Some((name, (entry.display_name, entry.description)))
            }
        })
        .collect()
}

pub fn manifest_path_in(dir: &Path) -> PathBuf {
    dir.join(MANIFEST)
}
pub fn manifest_path() -> Option<PathBuf> {
    crate::state::module_dir().map(|dir| manifest_path_in(&dir))
}

pub fn cache_dir() -> Option<PathBuf> {
    crate::state::module_dir().map(|dir| dir.join(CACHE_DIR))
}

/// A cached icon for one achievement API name, if the download already ran.
/// The helper appends `icons` once, so it takes the module directory, not
/// `cache_dir()` (passing the cache dir here looked in `icons/icons/...` and
/// silently disabled every real toast icon while the test toast still worked).
pub fn cached_icon(name: &str) -> Option<PathBuf> {
    let module_dir = crate::state::module_dir()?;
    cached_icon_in(&module_dir, name)
}

/// The same lookup against an explicit module directory, for the standalone
/// prefetch helper that runs outside the game.
fn cached_icon_in(module_dir: &Path, name: &str) -> Option<PathBuf> {
    if safe_name(name).is_none() {
        return None;
    }
    for extension in EXTENSIONS {
        let path = module_dir.join(CACHE_DIR).join(format!("{name}{extension}"));
        if path.is_file() {
            return Some(path);
        }
    }
    None
}

/// The first cached icon, used by the test toast when the schema has none.
pub fn first_cached_icon() -> Option<PathBuf> {
    let dir = cache_dir()?;
    let mut names: Vec<PathBuf> = fs::read_dir(dir)
        .ok()?
        .filter_map(|entry| entry.ok())
        .map(|entry| entry.path())
        .filter(|path| {
            path.is_file()
                && path
                    .extension()
                    .and_then(|value| value.to_str())
                    .map(|value| {
                        let lower = value.to_ascii_lowercase();
                        matches!(lower.as_str(), "png" | "jpg" | "jpeg" | "webp" | "gif")
                    })
                    .unwrap_or(false)
        })
        .collect();
    names.sort();
    names.into_iter().next()
}

/// Achievement names are schema keys, but they become file names here.
fn safe_name(name: &str) -> Option<&str> {
    if name.is_empty() || name.len() > 96 {
        return None;
    }
    if !name
        .bytes()
        .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'_' | b'-' | b'.'))
    {
        return None;
    }
    Some(name)
}

fn extension_from_url(url: &str) -> Option<&'static str> {
    let path = url.split(['?', '#']).next().unwrap_or(url).to_ascii_lowercase();
    if path.ends_with(".png") {
        Some(".png")
    } else if path.ends_with(".jpg") || path.ends_with(".jpeg") {
        Some(".jpg")
    } else if path.ends_with(".webp") {
        Some(".webp")
    } else if path.ends_with(".gif") {
        Some(".gif")
    } else {
        None
    }
}

fn host_allowed(url: &str) -> bool {
    let Some(rest) = url.strip_prefix("https://") else {
        return false;
    };
    let host = rest.split('/').next().unwrap_or("");
    HOSTS.iter().any(|allowed| allowed.eq_ignore_ascii_case(host))
}

fn magic_ok(bytes: &[u8]) -> bool {
    bytes.starts_with(&[0x89, b'P', b'N', b'G'])
        || bytes.starts_with(&[0xFF, 0xD8, 0xFF])
        || bytes.starts_with(b"GIF8")
        || (bytes.len() > 12 && &bytes[0..4] == b"RIFF" && &bytes[8..12] == b"WEBP")
}

fn magic_extension(bytes: &[u8]) -> Option<&'static str> {
    if bytes.starts_with(&[0x89, b'P', b'N', b'G']) {
        Some(".png")
    } else if bytes.starts_with(&[0xFF, 0xD8, 0xFF]) {
        Some(".jpg")
    } else if bytes.starts_with(b"GIF8") {
        Some(".gif")
    } else if bytes.len() > 12 && &bytes[0..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
        Some(".webp")
    } else {
        None
    }
}

/// One prefetch at a time: the watcher re-runs it whenever the manifest changes.
static PREFETCHING: AtomicBool = AtomicBool::new(false);

#[derive(Clone, Copy, Debug, Default)]
pub struct PrefetchStats {
    pub manifest: usize,
    pub cached: usize,
    pub downloaded: usize,
    pub failed: usize,
}

/// Reset the in-flight flag even if the thread panics: a stuck flag would
/// disable icon downloads until the game restarts.
struct PrefetchGuard;

impl Drop for PrefetchGuard {
    fn drop(&mut self) {
        PREFETCHING.store(false, Ordering::SeqCst);
    }
}

/// Download the missing icons in a background thread. Never blocks the hook or
/// the toast watcher, and every failure is only a log line.
pub fn start_prefetch() {
    if PREFETCHING.swap(true, Ordering::SeqCst) {
        return;
    }
    let Some(dir) = crate::state::module_dir() else {
        PREFETCHING.store(false, Ordering::SeqCst);
        return;
    };
    if std::thread::Builder::new()
        .name("shortcut-news-icons".into())
        .spawn(move || {
            let _guard = PrefetchGuard;
            let _ = prefetch_in(&dir);
        })
        .is_err()
    {
        PREFETCHING.store(false, Ordering::SeqCst);
    }
}

/// The downloader itself, parameterised by the `load_dlls` folder so the
/// in-game overlay and the standalone helper share one implementation.
pub(crate) fn prefetch_in(module_dir: &Path) -> PrefetchStats {
    let mut stats = PrefetchStats::default();
    let cache = module_dir.join(CACHE_DIR);
    let _ = fs::create_dir_all(&cache);

    let mut wanted: Vec<(String, String)> = Vec::new();
    if let Ok(text) = fs::read_to_string(module_dir.join(MANIFEST)) {
        match serde_json::from_str::<Manifest>(&text) {
            Ok(manifest) => {
                for (name, entry) in manifest.icons {
                    let url = if entry.icon.is_empty() { entry.gray } else { entry.icon };
                    if !url.is_empty() {
                        wanted.push((name, url));
                    }
                }
            }
            Err(error) => crate::log::write(&format!("icons: manifest parse failed: {error}")),
        }
    }
    // Goldberg-style schemas may already carry absolute icon URLs.
    wanted.extend(crate::state::schema_icon_urls());

    let total = wanted.len().min(MAX_ICONS);
    stats.manifest = total;
    let mut failures = 0usize;

    for (name, url) in wanted.into_iter().take(MAX_ICONS) {
        let Some(name) = safe_name(&name) else {
            stats.failed += 1;
            continue;
        };
        if cached_icon_in(module_dir, name).is_some() {
            stats.cached += 1;
            continue;
        }
        if !host_allowed(&url) {
            stats.failed += 1;
            if failures < 5 {
                crate::log::write(&format!("icons: host refused for {name}"));
            }
            failures += 1;
            continue;
        }
        let Some(bytes) = download(&url) else {
            stats.failed += 1;
            if failures < 5 {
                crate::log::write(&format!("icons: download failed for {name}"));
            }
            failures += 1;
            continue;
        };
        let extension = extension_from_url(&url)
            .or_else(|| magic_extension(&bytes))
            .unwrap_or(".png");
        let target = cache.join(format!("{name}{extension}"));
        let temporary = cache.join(format!("{name}.tmp"));
        let written = fs::write(&temporary, &bytes).is_ok();
        if written && fs::rename(&temporary, &target).is_ok() {
            stats.downloaded += 1;
        } else {
            let _ = fs::remove_file(&temporary);
            stats.failed += 1;
        }
    }

    crate::log::write(&format!(
        "icons: manifest={} cached={} downloaded={} failed={}",
        stats.manifest, stats.cached, stats.downloaded, stats.failed
    ));
    stats
}

fn download(url: &str) -> Option<Vec<u8>> {
    use windows::core::PCWSTR;
    use windows::Win32::Networking::WinInet::{
        InternetCloseHandle, InternetOpenUrlW, InternetOpenW, InternetReadFile, InternetSetOptionW,
        INTERNET_FLAG_NO_CACHE_WRITE, INTERNET_FLAG_RELOAD, INTERNET_OPEN_TYPE_PRECONFIG,
        INTERNET_OPTION_CONNECT_TIMEOUT, INTERNET_OPTION_RECEIVE_TIMEOUT,
    };

    let agent: Vec<u16> = "Shortcut News Overlay/0.7.5\0".encode_utf16().collect();
    let target: Vec<u16> = url.encode_utf16().chain(std::iter::once(0)).collect();

    unsafe {
        let session = InternetOpenW(
            PCWSTR(agent.as_ptr()),
            INTERNET_OPEN_TYPE_PRECONFIG.0,
            PCWSTR::null(),
            PCWSTR::null(),
            0,
        );
        if session.is_null() {
            return None;
        }

        let timeout: u32 = 8_000;
        for option in [INTERNET_OPTION_CONNECT_TIMEOUT, INTERNET_OPTION_RECEIVE_TIMEOUT] {
            let _ = InternetSetOptionW(
                Some(session as *const _),
                option,
                Some(&timeout as *const u32 as *const _),
                std::mem::size_of::<u32>() as u32,
            );
        }

        let request = InternetOpenUrlW(
            session as *const _,
            PCWSTR(target.as_ptr()),
            None,
            INTERNET_FLAG_RELOAD | INTERNET_FLAG_NO_CACHE_WRITE,
            None,
        );
        if request.is_null() {
            let _ = InternetCloseHandle(session as *const _);
            return None;
        }

        let mut data = Vec::new();
        let mut buffer = [0u8; 8192];
        loop {
            let mut read: u32 = 0;
            let result = InternetReadFile(
                request as *const _,
                buffer.as_mut_ptr() as *mut _,
                buffer.len() as u32,
                &mut read,
            );
            if result.is_err() || read == 0 {
                break;
            }
            data.extend_from_slice(&buffer[..read as usize]);
            if data.len() > MAX_ICON_BYTES {
                data.clear();
                break;
            }
        }

        let _ = InternetCloseHandle(request as *const _);
        let _ = InternetCloseHandle(session as *const _);

        if data.is_empty() || !magic_ok(&data) {
            return None;
        }
        Some(data)
    }
}

#[cfg(test)]
mod tests {
    use super::{
        cached_icon, extension_from_url, host_allowed, magic_extension, magic_ok, names_from_manifest,
        percentages_from_manifest, prefetch_in, safe_name, EXTENSIONS, MANIFEST,
    };

    #[test]
    fn schema_names_become_safe_file_names() {
        assert!(safe_name("class_0_unlocked").is_some());
        assert!(safe_name("A-1.b").is_some());
        assert!(safe_name("").is_none());
        assert!(safe_name("..\\evil").is_none());
        assert!(safe_name("with space").is_none());
        assert!(safe_name(&"x".repeat(97)).is_none());
    }

    #[test]
    fn the_extension_comes_from_the_url() {
        assert_eq!(extension_from_url("https://host/a/b.jpg"), Some(".jpg"));
        assert_eq!(extension_from_url("https://host/a/b.JPEG?x=1"), Some(".jpg"));
        assert_eq!(extension_from_url("https://host/a/b.png#frag"), Some(".png"));
        assert_eq!(extension_from_url("https://host/a/b.webp"), Some(".webp"));
        assert_eq!(extension_from_url("https://host/a/b"), None);
        assert_eq!(EXTENSIONS[0], ".png");
    }

    #[test]
    fn only_steam_cdn_hosts_are_allowed() {
        assert!(host_allowed("https://shared.fastly.steamstatic.com/a.jpg"));
        assert!(host_allowed("https://cdn.akamai.steamstatic.com/a.jpg"));
        assert!(!host_allowed("https://evil.example.com/a.jpg"));
        assert!(!host_allowed("http://shared.fastly.steamstatic.com/a.jpg"));
        assert!(!host_allowed("https://shared.fastly.steamstatic.com.evil/a.jpg"));
    }

    #[test]
    fn image_signatures_are_recognised() {
        assert!(magic_ok(&[0x89, b'P', b'N', b'G', 0x0D]));
        assert!(magic_ok(&[0xFF, 0xD8, 0xFF, 0xE0]));
        assert!(magic_ok(b"GIF89a"));
        assert!(magic_ok(b"RIFF\0\0\0\0WEBPVP8 "));
        assert!(!magic_ok(b"<html>error</html>"));
        assert_eq!(magic_extension(&[0xFF, 0xD8, 0xFF]), Some(".jpg"));
        assert_eq!(magic_extension(b"<html>"), None);
    }

    #[test]
    fn manifest_names_fill_the_toast_title() {
        let json = r#"{
            "appid": "3625660887",
            "icons": {
                "ACH_TUTORIAL": {
                    "icon": "https://shared.fastly.steamstatic.com/a.jpg",
                    "displayName": "First Steps",
                    "description": "Finish the tutorial."
                },
                "NO_NAME": { "icon": "https://shared.fastly.steamstatic.com/b.jpg" }
            }
        }"#;
        let names = names_from_manifest(json);
        assert_eq!(
            names.get("ACH_TUTORIAL"),
            Some(&("First Steps".to_string(), "Finish the tutorial.".to_string()))
        );
        assert!(!names.contains_key("NO_NAME"));
        assert!(names_from_manifest("not json").is_empty());
    }

    #[test]
    fn cached_icon_looks_in_the_module_icons_folder() {
        let dir = std::env::temp_dir().join(format!(
            "shcut-news-cached-icon-{}-{}",
            std::process::id(),
            "module"
        ));
        let _guard = crate::state::MODULE_DIR_TEST_LOCK.lock().unwrap();
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(dir.join("icons")).unwrap();
        std::fs::write(dir.join("icons").join("ACH_1.jpg"), b"x").unwrap();
        crate::state::load_config(Some(&dir));
        assert_eq!(
            cached_icon("ACH_1"),
            Some(dir.join("icons").join("ACH_1.jpg"))
        );
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn prefetch_in_refuses_foreign_hosts_without_network() {
        let dir = std::env::temp_dir().join(format!(
            "shcut-news-prefetch-{}-{}",
            std::process::id(),
            "hosts"
        ));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(
            dir.join(MANIFEST),
            r#"{"icons":{"ACH_1":{"icon":"https://evil.example.com/a.jpg"},"ACH_2":{"icon":"http://shared.fastly.steamstatic.com/b.jpg"}}}"#,
        )
        .unwrap();
        let stats = prefetch_in(&dir);
        assert_eq!(stats.manifest, 2);
        assert_eq!(stats.downloaded, 0);
        assert_eq!(stats.failed, 2);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn manifest_percentages_keep_only_valid_values() {
        let json = r#"{
            "appid": "3204330",
            "icons": {
                "normal": { "icon": "https://shared.fastly.steamstatic.com/a.jpg", "percent": 4.5 },
                "free": { "icon": "https://shared.fastly.steamstatic.com/z.jpg", "percent": 0 },
                "missing": { "icon": "https://shared.fastly.steamstatic.com/b.jpg" },
                "negative": { "icon": "https://shared.fastly.steamstatic.com/c.jpg", "percent": -1 },
                "over": { "icon": "https://shared.fastly.steamstatic.com/d.jpg", "percent": 101 },
                "text": { "icon": "https://shared.fastly.steamstatic.com/e.jpg", "percent": "rare" },
                "null": { "icon": "https://shared.fastly.steamstatic.com/f.jpg", "percent": null }
            }
        }"#;
        let percentages = percentages_from_manifest(json);
        assert_eq!(percentages.len(), 2);
        assert_eq!(percentages.get("normal"), Some(&4.5));
        assert_eq!(percentages.get("free"), Some(&0.0));
        assert!(!percentages.contains_key("missing"));
        assert!(!percentages.contains_key("negative"));
        assert!(!percentages.contains_key("over"));
        assert!(!percentages.contains_key("text"));
        assert!(!percentages.contains_key("null"));
        assert!(percentages_from_manifest("not json").is_empty());
    }
}
