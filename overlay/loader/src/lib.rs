#![allow(non_snake_case)]

//! A local `dxgi.dll` that the Windows loader picks up next to a game exe.
//!
//! The in-process achievement overlay has to be inside the game process before
//! the renderer starts. Emulators with a Goldberg `load_dlls` hook get that for
//! free, but RUNE, CODEX and plain Goldberg have no such hook. A `dxgi.dll` in
//! the game directory is loaded by the Windows loader itself, so this proxy
//! forwards every system `dxgi.dll` export to the real DLL and then loads
//! `steam_settings\load_dlls\shortcut_news_overlay.dll` into the process.
//!
//! `DllMain` runs while the process is still initializing (the proxy is a
//! dependency of `d3d11.dll`), so it only records the module handle. Loading the
//! real DLL, resolving the exports, loading the overlay and starting it all
//! happen lazily on the first forwarded call, which is always outside the loader
//! lock; the overlay's own `DllMain` can only spawn a gated fallback thread.
//!
//! Everything here is deliberately dependency-free: `kernel32` is declared by
//! hand so the proxy has no import table of its own beyond the system DLLs.

use std::cell::Cell;
use std::ffi::c_void;
use std::fs::OpenOptions;
use std::io::Write;
use std::os::windows::ffi::OsStrExt;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicIsize, AtomicUsize, Ordering};
use std::sync::Once;
use std::time::{SystemTime, UNIX_EPOCH};

/// Grepped straight out of the shipped `dxgi.dll` by the Lua backend so it can
/// tell our proxy apart from any other file with that name. It is written into
/// every log line below and must stay a literal in the binary.
const MARKER: &str = "shortcut-news-dxgi-loader";

const LOG_NAME: &str = "overlay-loader.log";
const OVERLAY_DLL: &str = "shortcut_news_overlay.dll";

/// `E_FAIL`, returned when the real DLL did not export a name we forward.
const E_FAIL: usize = 0x8000_4005;

type Handle = *mut c_void;

/// The four-slot forwarder every export funnels through.
type ForwardFn = unsafe extern "system" fn(usize, usize, usize, usize) -> usize;

/// The wide forwarder for the two `DXGID3D10*` exports. Their real arity is
/// undocumented (Wine implements `DXGID3D10CreateDevice` with seven arguments,
/// OptiScaler calls `DXGID3D10CreateLayeredDevice` with five), and on x64 the
/// callee simply ignores extra positional slots, so seven are forwarded: a
/// too-narrow stub would hand the callee a garbage out-pointer.
type Forward7Fn =
    unsafe extern "system" fn(usize, usize, usize, usize, usize, usize, usize) -> usize;

// Hand-written declarations: this crate must not depend on the `windows` crate.
#[link(name = "kernel32")]
unsafe extern "system" {
    fn GetModuleFileNameW(module: Handle, filename: *mut u16, size: u32) -> u32;
    fn GetSystemDirectoryW(buffer: *mut u16, size: u32) -> u32;
    fn LoadLibraryW(name: *const u16) -> Handle;
    fn GetProcAddress(module: Handle, name: *const u8) -> *mut c_void;
    fn GetLastError() -> u32;
}

/// DllMain only records the handle: spawning a Rust thread there crashed the
/// host before any export was called.
static INSTANCE: AtomicIsize = AtomicIsize::new(0);

#[no_mangle]
pub extern "system" fn DllMain(instance: isize, reason: u32, _reserved: *mut c_void) -> i32 {
    const DLL_PROCESS_ATTACH: u32 = 1;
    if reason == DLL_PROCESS_ATTACH {
        INSTANCE.store(instance, Ordering::SeqCst);
    }
    1
}

static INIT: Once = Once::new();

thread_local! {
    /// The real dxgi must not re-enter our forwarders while we resolve it.
    static IN_INIT: Cell<bool> = const { Cell::new(false) };
}

/// Resolve the real DLL and load the overlay exactly once, on the first call.
fn ensure_init() {
    if IN_INIT.with(|flag| flag.get()) {
        return;
    }
    INIT.call_once(|| {
        IN_INIT.with(|flag| flag.set(true));
        init();
        IN_INIT.with(|flag| flag.set(false));
    });
}

fn init() {
    let instance = INSTANCE.load(Ordering::SeqCst);
    let Some(game_dir) = module_dir(instance) else {
        return;
    };
    let load_dir = load_dir_for(&game_dir);
    let overlay = overlay_path(&load_dir, &game_dir);

    // The log belongs next to the overlay that was actually chosen: a proxy
    // loaded from `_storage_` must not create a second `steam_settings` tree
    // there just to hold its log, and users look where the overlay lives.
    // A log that cannot be created is never a reason to break a game: skip
    // every write silently when the folder is unavailable.
    let log = open_log(&log_dir_for(&overlay, &load_dir));
    let log = log.as_deref();

    let system_path = system_dir().map(|dir| dir.join("dxgi.dll"));
    write_log(log, &format!("start system={}", shown(system_path.as_deref())));

    // The full path is mandatory: `LoadLibraryW("dxgi.dll")` would resolve to
    // this very module and we would forward to ourselves.
    match system_path.as_deref().map(load_real) {
        Some(Ok(real)) => {
            let (resolved, missing) = resolve(real);
            if missing.is_empty() {
                write_log(log, &format!("resolved={resolved}/{}", EXPORTS.len()));
            } else {
                write_log(
                    log,
                    &format!(
                        "resolved={resolved}/{} missing={}",
                        EXPORTS.len(),
                        missing.join(",")
                    ),
                );
            }
        }
        Some(Err(code)) => write_log(log, &format!("real error={code}")),
        None => write_log(log, "real error=no-system-directory"),
    }

    match load_real(&overlay) {
        Ok(overlay) => {
            write_log(log, "overlay loaded");
            start_overlay(log, overlay);
        }
        Err(code) => write_log(log, &format!("overlay error={code}")),
    }
}

/// Call the overlay's start export, which is its only way in from outside
/// `DllMain`.
///
/// The overlay's `DllMain` cannot do COM or D3D work: it runs with the loader
/// lock held. Its `overlay_start` export runs the same start-up on this thread,
/// inside the game's first forwarded dxgi call, where the loader lock is free.
/// The call is non-blocking on the overlay side, so it cannot deadlock against
/// this thread's own `Once` if the overlay's gated fallback thread won the race.
fn start_overlay(log: Option<&Path>, overlay: Handle) {
    let start = unsafe { GetProcAddress(overlay, b"overlay_start\0".as_ptr()) };
    if start.is_null() {
        write_log(log, "overlay has no overlay_start export");
        return;
    }
    let start: unsafe extern "system" fn() = unsafe { std::mem::transmute(start) };
    unsafe { start() };
    write_log(log, "overlay start requested");
}

/// Where the overlay DLL may live. The normal case is the proxy's own folder.
/// Some engines (RE Engine copies `dxgi.dll` into `_storage_`) load the proxy
/// from a subfolder, while the plugin installs the overlay next to the exe, so
/// the parent's `steam_settings\load_dlls` is the second candidate.
fn overlay_path(load_dir: &Path, game_dir: &Path) -> PathBuf {
    let primary = load_dir.join(OVERLAY_DLL);
    if primary.is_file() {
        return primary;
    }
    // Only a proxy loaded from `_storage_` keeps the overlay next to the real
    // game folder. Any other layout must not invent a `steam_settings\load_dlls`
    // tree beside the game folder when the overlay is simply missing: the
    // exe-side path is where the loader log belongs then.
    let is_storage = game_dir
        .file_name()
        .and_then(|name| name.to_str())
        .map(|name| name.eq_ignore_ascii_case("_storage_"))
        .unwrap_or(false);
    if is_storage {
        if let Some(parent) = game_dir.parent() {
            return parent.join("steam_settings").join("load_dlls").join(OVERLAY_DLL);
        }
    }
    primary
}

/// `<game>\steam_settings\load_dlls`, where the emulator keeps the overlay.
fn load_dir_for(game_dir: &Path) -> PathBuf {
    game_dir.join("steam_settings").join("load_dlls")
}

/// The folder the loader log belongs in: next to the overlay DLL that was
/// actually chosen. A proxy loaded from `_storage_` would otherwise create a
/// second `steam_settings\load_dlls` tree there just to hold the log.
fn log_dir_for(overlay: &Path, fallback: &Path) -> PathBuf {
    overlay
        .parent()
        .map(Path::to_path_buf)
        .unwrap_or_else(|| fallback.to_path_buf())
}

/// The directory of this module, which is the game directory for a proxy DLL.
fn module_dir(instance: isize) -> Option<PathBuf> {
    let mut buffer = vec![0u16; 32768];
    let len = unsafe {
        GetModuleFileNameW(
            instance as Handle,
            buffer.as_mut_ptr(),
            buffer.len() as u32,
        )
    } as usize;
    if len == 0 || len >= buffer.len() {
        return None;
    }
    let path = PathBuf::from(String::from_utf16_lossy(&buffer[..len]));
    path.parent().map(Path::to_path_buf)
}

fn system_dir() -> Option<PathBuf> {
    let mut buffer = vec![0u16; 32768];
    let len = unsafe { GetSystemDirectoryW(buffer.as_mut_ptr(), buffer.len() as u32) } as usize;
    if len == 0 || len >= buffer.len() {
        return None;
    }
    Some(PathBuf::from(String::from_utf16_lossy(&buffer[..len])))
}

fn load_real(path: &Path) -> Result<Handle, u32> {
    let handle = load_library(path);
    if handle.is_null() {
        Err(unsafe { GetLastError() })
    } else {
        Ok(handle)
    }
}

fn load_library(path: &Path) -> Handle {
    let name: Vec<u16> = path
        .as_os_str()
        .encode_wide()
        .chain(std::iter::once(0))
        .collect();
    unsafe { LoadLibraryW(name.as_ptr()) }
}

fn shown(path: Option<&Path>) -> String {
    path.map(|p| p.display().to_string())
        .unwrap_or_else(|| "<unknown>".into())
}

fn open_log(load_dir: &Path) -> Option<PathBuf> {
    std::fs::create_dir_all(load_dir).ok()?;
    Some(load_dir.join(LOG_NAME))
}

fn write_log(path: Option<&Path>, message: &str) {
    let Some(path) = path else { return };
    let secs = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    if let Ok(mut file) = OpenOptions::new().create(true).append(true).open(path) {
        let _ = writeln!(file, "[{secs}] {MARKER} dxgi-loader {message}");
    }
}

// One slot per forwarded export. A zero slot means the real dxgi did not
// export that name; the stub then returns E_FAIL instead of jumping into null.
static CREATE_DXGI_FACTORY: AtomicUsize = AtomicUsize::new(0);
static CREATE_DXGI_FACTORY1: AtomicUsize = AtomicUsize::new(0);
static CREATE_DXGI_FACTORY2: AtomicUsize = AtomicUsize::new(0);
static DXGI_GET_DEBUG_INTERFACE1: AtomicUsize = AtomicUsize::new(0);
static DXGI_DECLARE_ADAPTER_REMOVAL_SUPPORT: AtomicUsize = AtomicUsize::new(0);
static DXGI_DISABLE_VBLANK_VIRTUALIZATION: AtomicUsize = AtomicUsize::new(0);
static DXGI_REPORT_ADAPTER_CONFIGURATION: AtomicUsize = AtomicUsize::new(0);
static DXGI_DUMP_JOURNAL: AtomicUsize = AtomicUsize::new(0);
static APPLY_COMPAT_RESOLUTION_QUIRKING: AtomicUsize = AtomicUsize::new(0);
static DXGI_D3D10_CREATE_DEVICE: AtomicUsize = AtomicUsize::new(0);
static DXGI_D3D10_CREATE_LAYERED_DEVICE: AtomicUsize = AtomicUsize::new(0);
static DXGI_D3D10_GET_LAYERED_DEVICE_SIZE: AtomicUsize = AtomicUsize::new(0);
static DXGI_D3D10_REGISTER_LAYERS: AtomicUsize = AtomicUsize::new(0);
static PIX_BEGIN_CAPTURE: AtomicUsize = AtomicUsize::new(0);
static PIX_END_CAPTURE: AtomicUsize = AtomicUsize::new(0);
static PIX_GET_CAPTURE_STATE: AtomicUsize = AtomicUsize::new(0);
static SET_APP_COMPAT_STRING_POINTER: AtomicUsize = AtomicUsize::new(0);
static UPDATE_HMD_EMULATION_STATUS: AtomicUsize = AtomicUsize::new(0);

/// Every function the system dxgi.dll exports, paired with its slot. The names
/// are NUL-terminated because `GetProcAddress` takes a C string.
const EXPORTS: [(&[u8], &AtomicUsize); 18] = [
    (b"CreateDXGIFactory\0", &CREATE_DXGI_FACTORY),
    (b"CreateDXGIFactory1\0", &CREATE_DXGI_FACTORY1),
    (b"CreateDXGIFactory2\0", &CREATE_DXGI_FACTORY2),
    (b"DXGIGetDebugInterface1\0", &DXGI_GET_DEBUG_INTERFACE1),
    (
        b"DXGIDeclareAdapterRemovalSupport\0",
        &DXGI_DECLARE_ADAPTER_REMOVAL_SUPPORT,
    ),
    (
        b"DXGIDisableVBlankVirtualization\0",
        &DXGI_DISABLE_VBLANK_VIRTUALIZATION,
    ),
    (
        b"DXGIReportAdapterConfiguration\0",
        &DXGI_REPORT_ADAPTER_CONFIGURATION,
    ),
    (b"DXGIDumpJournal\0", &DXGI_DUMP_JOURNAL),
    (
        b"ApplyCompatResolutionQuirking\0",
        &APPLY_COMPAT_RESOLUTION_QUIRKING,
    ),
    (b"DXGID3D10CreateDevice\0", &DXGI_D3D10_CREATE_DEVICE),
    (
        b"DXGID3D10CreateLayeredDevice\0",
        &DXGI_D3D10_CREATE_LAYERED_DEVICE,
    ),
    (
        b"DXGID3D10GetLayeredDeviceSize\0",
        &DXGI_D3D10_GET_LAYERED_DEVICE_SIZE,
    ),
    (b"DXGID3D10RegisterLayers\0", &DXGI_D3D10_REGISTER_LAYERS),
    (b"PIXBeginCapture\0", &PIX_BEGIN_CAPTURE),
    (b"PIXEndCapture\0", &PIX_END_CAPTURE),
    (b"PIXGetCaptureState\0", &PIX_GET_CAPTURE_STATE),
    (
        b"SetAppCompatStringPointer\0",
        &SET_APP_COMPAT_STRING_POINTER,
    ),
    (b"UpdateHMDEmulationStatus\0", &UPDATE_HMD_EMULATION_STATUS),
];

/// Resolve every forwarded name and report the real count plus the names the
/// system DLL did not export. The two data exports below are our own stubs, so
/// they are not part of this count.
fn resolve(real: Handle) -> (usize, Vec<&'static str>) {
    let mut found = [false; EXPORTS.len()];
    let mut missing = Vec::new();
    for (index, (name, slot)) in EXPORTS.into_iter().enumerate() {
        let address = unsafe { GetProcAddress(real, name.as_ptr()) } as usize;
        slot.store(address, Ordering::SeqCst);
        found[index] = address != 0;
        if address == 0 {
            missing.push(export_name(name));
        }
    }
    (count_found(&found), missing)
}

/// The printable name of one `EXPORTS` entry (the table stores C strings).
fn export_name(name: &'static [u8]) -> &'static str {
    let name = name.strip_suffix(&[0]).unwrap_or(name);
    std::str::from_utf8(name).unwrap_or("<invalid>")
}

/// How many names were found, from one flag per name. Pure so the log line can
/// be tested without loading a DLL.
fn count_found(found: &[bool]) -> usize {
    found.iter().filter(|found| **found).count()
}

/// x64 Windows passes the first four integer/pointer arguments in RCX/RDX/R8/R9
/// whatever the callee's declared arity is, so one four-slot forwarder covers
/// every export that takes up to four arguments, and `usize` is register width
/// so no argument is truncated.
#[inline]
unsafe fn call(slot: &AtomicUsize, a: usize, b: usize, c: usize, d: usize) -> usize {
    ensure_init();
    let target = slot.load(Ordering::SeqCst);
    if target == 0 {
        return E_FAIL;
    }
    let forward: ForwardFn = std::mem::transmute(target);
    forward(a, b, c, d)
}

/// The wide forwarder for the `DXGID3D10*` exports.
///
/// The target arity is undocumented: Wine implements `DXGID3D10CreateDevice`
/// as `(module, factory, adapter, flags, feature_levels, level_count, device)`
/// (seven) while OptiScaler calls `DXGID3D10CreateLayeredDevice` with five.
/// On x64 every argument is positional, so forwarding seven slots is safe for
/// any callee taking at most seven and extra slots are ignored; a four-slot
/// stub, by contrast, hands the callee a garbage out-device pointer.
#[inline]
unsafe fn call7(
    slot: &AtomicUsize,
    a: usize,
    b: usize,
    c: usize,
    d: usize,
    e: usize,
    f: usize,
    g: usize,
) -> usize {
    ensure_init();
    let target = slot.load(Ordering::SeqCst);
    if target == 0 {
        return E_FAIL;
    }
    let forward: Forward7Fn = std::mem::transmute(target);
    forward(a, b, c, d, e, f, g)
}

#[no_mangle]
pub unsafe extern "system" fn CreateDXGIFactory(a: usize, b: usize, c: usize, d: usize) -> usize {
    call(&CREATE_DXGI_FACTORY, a, b, c, d)
}

#[no_mangle]
pub unsafe extern "system" fn CreateDXGIFactory1(a: usize, b: usize, c: usize, d: usize) -> usize {
    call(&CREATE_DXGI_FACTORY1, a, b, c, d)
}

#[no_mangle]
pub unsafe extern "system" fn CreateDXGIFactory2(a: usize, b: usize, c: usize, d: usize) -> usize {
    call(&CREATE_DXGI_FACTORY2, a, b, c, d)
}

#[no_mangle]
pub unsafe extern "system" fn DXGIGetDebugInterface1(a: usize, b: usize, c: usize, d: usize) -> usize {
    call(&DXGI_GET_DEBUG_INTERFACE1, a, b, c, d)
}

#[no_mangle]
pub unsafe extern "system" fn DXGIDeclareAdapterRemovalSupport(
    a: usize,
    b: usize,
    c: usize,
    d: usize,
) -> usize {
    call(&DXGI_DECLARE_ADAPTER_REMOVAL_SUPPORT, a, b, c, d)
}

#[no_mangle]
pub unsafe extern "system" fn DXGIDisableVBlankVirtualization(
    a: usize,
    b: usize,
    c: usize,
    d: usize,
) -> usize {
    call(&DXGI_DISABLE_VBLANK_VIRTUALIZATION, a, b, c, d)
}

#[no_mangle]
pub unsafe extern "system" fn DXGIReportAdapterConfiguration(
    a: usize,
    b: usize,
    c: usize,
    d: usize,
) -> usize {
    call(&DXGI_REPORT_ADAPTER_CONFIGURATION, a, b, c, d)
}

#[no_mangle]
pub unsafe extern "system" fn DXGIDumpJournal(a: usize, b: usize, c: usize, d: usize) -> usize {
    call(&DXGI_DUMP_JOURNAL, a, b, c, d)
}

#[no_mangle]
pub unsafe extern "system" fn ApplyCompatResolutionQuirking(
    a: usize,
    b: usize,
    c: usize,
    d: usize,
) -> usize {
    call(&APPLY_COMPAT_RESOLUTION_QUIRKING, a, b, c, d)
}

#[no_mangle]
pub unsafe extern "system" fn DXGID3D10CreateDevice(
    a: usize,
    b: usize,
    c: usize,
    d: usize,
    e: usize,
    f: usize,
    g: usize,
) -> usize {
    call7(&DXGI_D3D10_CREATE_DEVICE, a, b, c, d, e, f, g)
}

#[no_mangle]
pub unsafe extern "system" fn DXGID3D10CreateLayeredDevice(
    a: usize,
    b: usize,
    c: usize,
    d: usize,
    e: usize,
    f: usize,
    g: usize,
) -> usize {
    call7(&DXGI_D3D10_CREATE_LAYERED_DEVICE, a, b, c, d, e, f, g)
}

#[no_mangle]
pub unsafe extern "system" fn DXGID3D10GetLayeredDeviceSize(
    a: usize,
    b: usize,
    c: usize,
    d: usize,
) -> usize {
    call(&DXGI_D3D10_GET_LAYERED_DEVICE_SIZE, a, b, c, d)
}

#[no_mangle]
pub unsafe extern "system" fn DXGID3D10RegisterLayers(
    a: usize,
    b: usize,
    c: usize,
    d: usize,
) -> usize {
    call(&DXGI_D3D10_REGISTER_LAYERS, a, b, c, d)
}

#[no_mangle]
pub unsafe extern "system" fn PIXBeginCapture(a: usize, b: usize, c: usize, d: usize) -> usize {
    call(&PIX_BEGIN_CAPTURE, a, b, c, d)
}

#[no_mangle]
pub unsafe extern "system" fn PIXEndCapture(a: usize, b: usize, c: usize, d: usize) -> usize {
    call(&PIX_END_CAPTURE, a, b, c, d)
}

#[no_mangle]
pub unsafe extern "system" fn PIXGetCaptureState(a: usize, b: usize, c: usize, d: usize) -> usize {
    call(&PIX_GET_CAPTURE_STATE, a, b, c, d)
}

#[no_mangle]
pub unsafe extern "system" fn SetAppCompatStringPointer(
    a: usize,
    b: usize,
    c: usize,
    d: usize,
) -> usize {
    call(&SET_APP_COMPAT_STRING_POINTER, a, b, c, d)
}

#[no_mangle]
pub unsafe extern "system" fn UpdateHMDEmulationStatus(
    a: usize,
    b: usize,
    c: usize,
    d: usize,
) -> usize {
    call(&UPDATE_HMD_EMULATION_STATUS, a, b, c, d)
}

/// `CompatString` and `CompatValue` are data exports in the system dxgi.dll.
/// They are exported as tiny functions here: a caller that walks the export
/// table and jumps to every entry must not land in a non-executable data page.
/// Nothing a D3D11/D3D12 game loads imports these names.
#[no_mangle]
pub unsafe extern "system" fn CompatString() -> usize {
    0
}

#[no_mangle]
pub unsafe extern "system" fn CompatValue() -> usize {
    0
}

#[cfg(test)]
mod tests {
    use super::{count_found, export_name, load_dir_for, log_dir_for, overlay_path};
    use std::path::Path;

    #[test]
    fn the_overlay_lives_under_the_emulator_folder() {
        let dir = load_dir_for(Path::new(r"D:\Games\TestGame"));
        assert_eq!(
            dir,
            Path::new(r"D:\Games\TestGame\steam_settings\load_dlls")
        );
    }

    #[test]
    fn the_d3d10_shims_forward_seven_arguments() {
        // Compile-time arity pin: the target arity is undocumented, so the
        // stubs forward seven slots and never fewer than the widest documented
        // caller. This test stops compiling if either stub narrows again.
        let _: unsafe extern "system" fn(usize, usize, usize, usize, usize, usize, usize) -> usize =
            super::DXGID3D10CreateDevice;
        let _: unsafe extern "system" fn(usize, usize, usize, usize, usize, usize, usize) -> usize =
            super::DXGID3D10CreateLayeredDevice;
    }

    #[test]
    fn a_missing_overlay_keeps_the_exe_side_log_folder() {
        let game_dir = Path::new(r"D:\Games\TestGame");
        let load_dir = load_dir_for(game_dir);
        assert_eq!(
            overlay_path(&load_dir, game_dir),
            Path::new(r"D:\Games\TestGame\steam_settings\load_dlls\shortcut_news_overlay.dll"),
            "a missing overlay must not create a tree beside the game folder"
        );
    }

    #[test]
    fn a_proxy_loaded_from_a_subfolder_falls_back_to_the_exe_folder() {
        let game_dir = Path::new(r"D:\Games\TestGame\_storage_");
        let load_dir = game_dir.join("steam_settings").join("load_dlls");
        let path = overlay_path(&load_dir, game_dir);
        assert_eq!(
            path,
            Path::new(r"D:\Games\TestGame\steam_settings\load_dlls\shortcut_news_overlay.dll")
        );
    }

    #[test]
    fn the_log_lives_next_to_the_overlay_that_was_chosen() {
        // A proxy loaded from `_storage_` logs in the exe-side folder the
        // overlay came from, never in a `_storage_\steam_settings` tree.
        let game_dir = Path::new(r"D:\Games\TestGame\_storage_");
        let load_dir = load_dir_for(game_dir);
        let overlay = overlay_path(&load_dir, game_dir);
        assert_eq!(
            log_dir_for(&overlay, &load_dir),
            Path::new(r"D:\Games\TestGame\steam_settings\load_dlls")
        );
        // The normal layout logs in the module's own `load_dlls`. The primary
        // overlay has to exist for `overlay_path` to keep it, so this case uses
        // a real throwaway folder.
        let root = std::env::temp_dir().join(format!(
            "shcut-news-loader-{}",
            std::process::id()
        ));
        let game_dir = root.join("NormalGame");
        let load_dir = load_dir_for(&game_dir);
        std::fs::create_dir_all(&load_dir).unwrap();
        std::fs::write(load_dir.join(super::OVERLAY_DLL), b"dll").unwrap();
        let overlay = overlay_path(&load_dir, &game_dir);
        assert_eq!(log_dir_for(&overlay, &load_dir), load_dir);
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn the_resolve_report_counts_only_real_exports() {
        assert_eq!((count_found(&[true; 18]), 18), (18, 18));
        let mut found = [true; 18];
        found[2] = false;
        found[7] = false;
        found[11] = false;
        assert_eq!((count_found(&found), found.len()), (15, 18));
        assert_eq!((count_found(&[false; 18]), 18), (0, 18));
        assert_eq!(export_name(b"CreateDXGIFactory\0"), "CreateDXGIFactory");
    }
}
