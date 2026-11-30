#![allow(non_snake_case, clippy::missing_safety_doc)]

mod hook;
mod icons;
mod log;
mod render;
mod state;
mod watch;

use std::ffi::c_void;
use std::path::{Path, PathBuf};
use std::time::Duration;
use windows::Win32::System::Com::{CoInitializeEx, COINIT_MULTITHREADED};
use windows::Win32::System::LibraryLoader::GetModuleFileNameW;
use windows::Win32::Foundation::HMODULE;

/// A D3D12 runtime may load a few seconds after SteamAPI_Init; 15 s covers the
/// observed DD2 startup while still installing the hook early in a D3D11 game.
const RENDERER_PROBE_TICKS: usize = 150;
const RENDERER_PROBE_INTERVAL: Duration = Duration::from_millis(100);

/// D3D12 runtimes a DX12 title ships next to its exe. The overlay only draws
/// through D3D11, so finding one of these means the process must stay inert.
const DX12_MARKERS: &[&str] = &["D3D12\\D3D12Core.dll", "D3D12Core.dll", "d3d12.dll"];

#[no_mangle]
pub extern "system" fn DllMain(instance: isize, reason: u32, _reserved: *mut c_void) -> i32 {
    const DLL_PROCESS_ATTACH: u32 = 1;
    if reason == DLL_PROCESS_ATTACH {
        let instance = instance as usize;
        let _ = std::thread::Builder::new()
            .name("shortcut-news-overlay-init".into())
            .spawn(move || init(instance as *mut c_void));
    }
    1
}

fn init(instance: *mut c_void) {
    let dir = module_dir(instance);
    if let Some(dir) = &dir {
        log::init(dir.join("overlay.log"));
        log::write(&format!("init: module dir {}", dir.display()));
    }

    state::load_config(dir.as_deref());

    // A shared `load_dlls` folder or a Steam shortcut can put this DLL into the
    // wrong process. The config may name the host exe; the check has to run
    // before any COM or D3D work, so the config is loaded first.
    let host = host_exe_path();
    let host_name = host
        .as_deref()
        .and_then(Path::file_name)
        .map(|name| name.to_string_lossy().into_owned())
        .unwrap_or_default();
    let expected_exe = state::config().exe;
    if !host_matches(&expected_exe, &host_name) {
        log::write("host exe mismatch, overlay disabled");
        return;
    }

    // A D3D12 title ships its runtime next to the exe, and that marker is
    // visible before the process ever loads it. Checking the host directory
    // keeps a DX12 game completely inert instead of waiting out the probe.
    if let Some(host_dir) = host.as_deref().and_then(Path::parent) {
        if marker_present(host_dir, DX12_MARKERS) {
            log::write("dx12 markers found, overlay disabled");
            return;
        }
    }

    unsafe {
        let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
    }

    // Wait until the renderer reveals itself. A D3D12 game must never receive a
    // D3D11 device or a Present hook: creating either in DD2 crashed the game
    // while REFramework hooked the same Present vtable. No D3D/DXGI work
    // happens before this decision, so a DX12 game stays completely inert.
    for _ in 0..RENDERER_PROBE_TICKS {
        if hook::dx12_loaded() {
            log::write("dx12 detected, overlay disabled");
            return;
        }
        std::thread::sleep(RENDERER_PROBE_INTERVAL);
    }

    if let Err(error) = unsafe { hook::install() } {
        log::write(&format!("hook install failed: {error}"));
        return;
    }
    log::write("present hook installed");

    watch::start(dir);
}

/// Full path of the host executable, which is the game rather than this DLL.
fn host_exe_path() -> Option<PathBuf> {
    let mut buffer = vec![0u16; 32768];
    let len = unsafe { GetModuleFileNameW(None, &mut buffer) } as usize;
    if len == 0 {
        return None;
    }
    Some(PathBuf::from(String::from_utf16_lossy(&buffer[..len])))
}

/// Empty `expected` means the config does not gate on the host at all. An empty
/// `actual` means the host path could not be read; that diagnostic failure must
/// not disable an otherwise working overlay.
fn host_matches(expected: &str, actual: &str) -> bool {
    let expected = expected.trim();
    if expected.is_empty() {
        return true;
    }
    let actual = actual.trim();
    if actual.is_empty() {
        return true;
    }
    expected.eq_ignore_ascii_case(actual) || expected.to_lowercase() == actual.to_lowercase()
}

/// True when any of `names` (relative paths allowed) exists inside `dir`.
fn marker_present(dir: &Path, names: &[&str]) -> bool {
    names.iter().any(|name| dir.join(name).is_file())
}

fn module_dir(instance: *mut c_void) -> Option<PathBuf> {
    let mut buffer = vec![0u16; 32768];
    let len = unsafe { GetModuleFileNameW(Some(HMODULE(instance)), &mut buffer) } as usize;
    if len == 0 {
        return None;
    }
    let path = String::from_utf16_lossy(&buffer[..len]);
    Path::new(&path).parent().map(Path::to_path_buf)
}

#[cfg(test)]
mod tests {
    use super::{host_matches, marker_present, DX12_MARKERS};
    use std::path::PathBuf;

    #[test]
    fn an_empty_expected_exe_matches_any_host() {
        assert!(host_matches("", "SomeGame.exe"));
        assert!(host_matches("   ", "SomeGame.exe"));
    }

    #[test]
    fn the_host_exe_is_compared_without_case() {
        assert!(host_matches("SomeGame.exe", "SomeGame.exe"));
        assert!(host_matches("somegame.EXE", "SomeGame.exe"));
        assert!(host_matches(" SomeGame.exe ", "SomeGame.exe"));
    }

    #[test]
    fn a_different_host_exe_does_not_match() {
        assert!(!host_matches("SomeGame.exe", "OtherGame.exe"));
        assert!(!host_matches("SomeGame.exe", "SomeGame.exe.bak"));
    }

    #[test]
    fn an_unreadable_host_name_keeps_the_overlay_enabled() {
        assert!(host_matches("SomeGame.exe", ""));
    }

    #[test]
    fn a_dx12_marker_next_to_the_exe_is_found() {
        let dir = temp_dir("marker");
        std::fs::create_dir_all(&dir).expect("temp dir created");
        std::fs::write(dir.join("d3d12.dll"), b"marker").expect("marker written");

        assert!(marker_present(&dir, DX12_MARKERS));
        assert!(marker_present(&dir, &["d3d12.dll"]));
        assert!(!marker_present(&dir, &["D3D12Core.dll"]));

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_directory_without_markers_reports_none() {
        let dir = temp_dir("empty");
        std::fs::create_dir_all(&dir).expect("temp dir created");

        assert!(!marker_present(&dir, DX12_MARKERS));
        assert!(!marker_present(&dir.join("does-not-exist"), DX12_MARKERS));

        let _ = std::fs::remove_dir_all(&dir);
    }

    fn temp_dir(label: &str) -> PathBuf {
        let nanos = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        std::env::temp_dir().join(format!(
            "shortcut-news-overlay-test-{label}-{}-{nanos}",
            std::process::id()
        ))
    }
}
