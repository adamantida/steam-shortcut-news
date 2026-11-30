#![allow(non_snake_case, clippy::missing_safety_doc)]

mod dx12;
mod hook;
mod icons;
mod log;
mod render;
mod state;
mod toast_image;
mod watch;

use std::ffi::c_void;
use std::path::{Path, PathBuf};
use windows::Win32::Foundation::HMODULE;
use windows::Win32::System::Com::{CoInitializeEx, COINIT_MULTITHREADED};
use windows::Win32::System::LibraryLoader::GetModuleFileNameW;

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

    unsafe {
        let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
    }

    // Both swap chain classes are hooked with function detours. The flip-model
    // class covers every D3D12 game and every modern D3D11 one; the legacy
    // bitblt class covers older D3D11 titles. Rewriting a swap chain vtable is
    // what crashed DD2, so nothing here touches a vtable.
    if let Err(error) = unsafe { hook::install_flip() } {
        log::write(&format!("flip hook failed: {error}"));
    }
    if let Err(error) = unsafe { hook::install() } {
        log::write(&format!("legacy hook failed: {error}"));
    }
    if !hook::active() {
        log::write("no present hook installed, overlay disabled");
        return;
    }
    log::write("present hooks installed");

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
    use super::host_matches;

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
}
