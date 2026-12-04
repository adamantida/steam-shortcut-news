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
use std::panic::{catch_unwind, AssertUnwindSafe};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicIsize, AtomicU8, Ordering};
use windows::core::w;
use windows::Win32::Foundation::{FreeLibrary, HMODULE};
use windows::Win32::System::Com::{CoInitializeEx, COINIT_MULTITHREADED};
use windows::Win32::System::LibraryLoader::{
    DisableThreadLibraryCalls, GetModuleFileNameW, LoadLibraryW,
};

/// The module handle, recorded by `DllMain` and read by both start paths.
static INSTANCE: AtomicIsize = AtomicIsize::new(0);

/// Start-up state: 0 = not started, 1 = starting, 2 = started.
static START: AtomicU8 = AtomicU8::new(0);

#[no_mangle]
pub extern "system" fn DllMain(instance: isize, reason: u32, _reserved: *mut c_void) -> i32 {
    const DLL_PROCESS_ATTACH: u32 = 1;
    if reason == DLL_PROCESS_ATTACH {
        INSTANCE.store(instance, Ordering::SeqCst);
        // This DLL handles no per-thread attach work; without this every thread
        // the game creates calls back into it.
        unsafe {
            let _ = DisableThreadLibraryCalls(HMODULE(instance as *mut c_void));
        }
        // `DllMain` runs with the loader lock held, so it must not do any COM,
        // D3D or `LoadLibrary` work itself. Creating the thread is allowed only
        // because its first statement parks on the loader lock and returns
        // after this function has (see `loader_lock_gate`). Emulators with a
        // Goldberg `load_dlls` hook have no other way in; the `dxgi.dll` proxy
        // calls `overlay_start` instead.
        let _ = std::thread::Builder::new()
            .name("shortcut-news-overlay-init".into())
            .spawn(|| {
                loader_lock_gate();
                start_once("DllMain thread");
            });
    }
    1
}

/// Start the overlay from outside `DllMain`.
///
/// `overlay/loader` resolves this export right after it loads the DLL and calls
/// it from the game's first forwarded dxgi call, which runs with the loader
/// lock free. That path starts the overlay on a game thread before the first
/// swap chain exists, without the loader-lock hazard `DllMain` has.
#[no_mangle]
pub extern "system" fn overlay_start() {
    start_once("loader export");
}

/// Run start-up on whichever path gets here first.
///
/// The loader export and the `DllMain` fallback thread race. The loser returns
/// immediately instead of waiting: the loader's thread is inside its own
/// `Once` while the winner calls back into the proxy for its dummy devices, so
/// blocking there would deadlock. A panic is contained so it cannot unwind
/// into the loader's call site or abort the game through an `extern "system"`
/// boundary.
fn start_once(source: &'static str) {
    let instance = INSTANCE.load(Ordering::SeqCst);
    if instance == 0 || !claim_start(&START) {
        return;
    }
    let _ = catch_unwind(AssertUnwindSafe(|| init(instance as *mut c_void, source)));
    START.store(2, Ordering::SeqCst);
}

/// Claim the right to run start-up. `false` means another path already is or
/// did, and the caller must return rather than wait.
fn claim_start(state: &AtomicU8) -> bool {
    state
        .compare_exchange(0, 1, Ordering::SeqCst, Ordering::SeqCst)
        .is_ok()
}

/// Block until the thread that entered `DllMain` has returned.
///
/// `DllMain` holds the loader lock, and `LoadLibraryW` takes the same lock, so
/// this call parks the fallback thread until the attach has finished instead of
/// letting its COM and D3D work run under the loader lock — the crash this
/// repository's own `dxgi.dll` proxy documents. `kernel32.dll` is already
/// loaded, so the call only takes the lock and bumps a reference count. The
/// wait ends when `DllMain` returns, well before the game creates a swap chain,
/// so the hook is not delayed.
fn loader_lock_gate() {
    let Ok(module) = (unsafe { LoadLibraryW(w!("kernel32.dll")) }) else {
        return;
    };
    unsafe {
        let _ = FreeLibrary(module);
    }
}

fn init(instance: *mut c_void, source: &'static str) {
    let dir = module_dir(instance);
    if let Some(dir) = &dir {
        log::init(dir.join("overlay.log"));
        log::write(&format!("init: via {source}, module dir {}", dir.display()));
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

/// Download the missing icons for a `load_dlls` folder. Shared by the in-game
/// overlay and the standalone `icons_prefetch` helper, so the Steam/plugin
/// process can fill the cache without launching the game.
pub fn prefetch_icons_in(dir: &Path) -> (usize, usize, usize, usize) {
    let stats = icons::prefetch_in(dir);
    (stats.manifest, stats.cached, stats.downloaded, stats.failed)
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

    #[test]
    fn only_the_first_start_path_runs_the_overlay() {
        use super::claim_start;
        use std::sync::atomic::{AtomicU8, Ordering};

        let state = AtomicU8::new(0);
        assert!(claim_start(&state), "the first path runs start-up");
        assert!(
            !claim_start(&state),
            "the second path must return instead of waiting for the first"
        );
        state.store(2, Ordering::SeqCst);
        assert!(!claim_start(&state), "a finished start is never repeated");
    }
}
