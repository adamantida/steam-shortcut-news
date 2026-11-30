//! Present interception.
//!
//! DXGI gives a D3D11 `DISCARD` swap chain and a flip-model/D3D12 swap chain
//! *different* COM classes, so patching one vtable covers only half of them and
//! some engines (RE Engine) treat a rewritten swap chain vtable as tampering.
//! Instead this module detours the `Present` / `Present1` functions themselves:
//! the vtable stays untouched and every swap chain of that class is covered.
//!
//! The function addresses come from a dummy D3D11 swap chain (legacy D3D11) and
//! from the game's own swap chain, which is reported by a `CreateSwapChainForHwnd`
//! detour that also captures the D3D12 command queue the overlay has to reuse.

use std::cell::Cell;
use std::ffi::c_void;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use windows::core::{w, Interface, PCWSTR};
use windows::Win32::Foundation::{E_FAIL, HMODULE, HWND};
use windows::Win32::Graphics::Direct3D::{D3D_FEATURE_LEVEL_11_0, D3D_DRIVER_TYPE_HARDWARE};
use windows::Win32::Graphics::Direct3D11::{
    D3D11CreateDeviceAndSwapChain, D3D11_CREATE_DEVICE_BGRA_SUPPORT, D3D11_SDK_VERSION,
};
use windows::Win32::Graphics::Direct3D12::{
    D3D12CreateDevice, ID3D12CommandQueue, ID3D12CommandQueue_Vtbl, ID3D12Device,
    D3D12_COMMAND_LIST_TYPE_DIRECT, D3D12_COMMAND_QUEUE_DESC,
};
use windows::Win32::Graphics::Dxgi::Common::{
    DXGI_ALPHA_MODE_IGNORE, DXGI_FORMAT_B8G8R8A8_UNORM, DXGI_MODE_DESC, DXGI_SAMPLE_DESC,
};
use windows::Win32::Graphics::Dxgi::{
    CreateDXGIFactory1, IDXGIAdapter, IDXGIFactory2, IDXGISwapChain, IDXGISwapChain1,
    DXGI_SWAP_CHAIN_DESC, DXGI_SWAP_CHAIN_DESC1, DXGI_SWAP_EFFECT_DISCARD,
    DXGI_SWAP_EFFECT_FLIP_DISCARD, DXGI_USAGE_RENDER_TARGET_OUTPUT,
};
use windows::Win32::System::LibraryLoader::GetModuleHandleW;
use windows::Win32::UI::WindowsAndMessaging::{CreateWindowExW, WINDOW_EX_STYLE, WINDOW_STYLE};

type HResult = windows::core::HRESULT;
type PresentFn = unsafe extern "system" fn(*mut c_void, u32, u32) -> HResult;
type Present1Fn = unsafe extern "system" fn(*mut c_void, u32, u32, *const c_void) -> HResult;
type ExecuteCommandListsFn =
    unsafe extern "system" fn(*mut c_void, u32, *const *mut c_void);

/// One detoured function: the address we replaced and the trampoline that runs
/// the original. Two slots are enough: the bitblt class and the flip-model class.
struct HookSlot {
    target: AtomicUsize,
    original: AtomicUsize,
}

impl HookSlot {
    const fn new() -> Self {
        Self {
            target: AtomicUsize::new(0),
            original: AtomicUsize::new(0),
        }
    }

    fn is_free(&self) -> bool {
        self.original.load(Ordering::SeqCst) == 0
    }
}

static PRESENT_A: HookSlot = HookSlot::new();
static PRESENT_B: HookSlot = HookSlot::new();
static PRESENT1_A: HookSlot = HookSlot::new();
static PRESENT1_B: HookSlot = HookSlot::new();

static ACTIVE: AtomicBool = AtomicBool::new(false);
static DEACTIVATED: AtomicBool = AtomicBool::new(false);
static FIRST_HIT: AtomicBool = AtomicBool::new(false);
static EXECUTE_ORIGINAL: AtomicUsize = AtomicUsize::new(0);

/// The command queues a D3D12 game submits on. `GetDevice` refuses the
/// `ID3D12CommandQueue` IID, so they are learned from `ExecuteCommandLists` and
/// only wrapped here, outside the queue call itself. Several are kept because a
/// title submits on a compute or copy queue first and the renderer needs the
/// direct one that owns the back buffer.
static QUEUES: [AtomicUsize; 8] = [const { AtomicUsize::new(0) }; 8];

thread_local! {
    static IN_PRESENT: Cell<bool> = Cell::new(false);
}

/// True when the host process already loaded a D3D12 runtime. Used only to
/// decide whether a second D3D11 device is acceptable.
pub fn dx12_loaded() -> bool {
    module_loaded(w!("d3d12.dll")) || module_loaded(w!("D3D12Core.dll"))
}

fn module_loaded(name: PCWSTR) -> bool {
    unsafe {
        match GetModuleHandleW(name) {
            Ok(handle) => !handle.0.is_null(),
            Err(_) => false,
        }
    }
}

/// True once at least one Present class is hooked.
pub fn active() -> bool {
    ACTIVE.load(Ordering::SeqCst)
}

/// The D3D12 command queues seen so far. Each wrapper adds its own reference
/// and the caller releases it normally.
pub fn dx12_queues() -> Vec<ID3D12CommandQueue> {
    let mut result = Vec::new();
    for slot in QUEUES.iter() {
        let raw = slot.load(Ordering::SeqCst) as *mut c_void;
        if raw.is_null() {
            continue;
        }
        let borrowed = unsafe { ID3D12CommandQueue::from_raw(raw) };
        result.push(borrowed.clone());
        std::mem::forget(borrowed);
    }
    result
}

/// Detour the `Present` of the legacy D3D11 swap chain class. Modern flip-model
/// titles are hooked through their own swap chain instead.
pub unsafe fn install() -> windows::core::Result<()> {
    let hwnd = hidden_window()?;

    let desc = DXGI_SWAP_CHAIN_DESC {
        BufferDesc: DXGI_MODE_DESC {
            Width: 8,
            Height: 8,
            Format: DXGI_FORMAT_B8G8R8A8_UNORM,
            ..Default::default()
        },
        SampleDesc: DXGI_SAMPLE_DESC {
            Count: 1,
            Quality: 0,
        },
        BufferUsage: DXGI_USAGE_RENDER_TARGET_OUTPUT,
        BufferCount: 1,
        OutputWindow: hwnd,
        Windowed: windows::core::BOOL(1),
        SwapEffect: DXGI_SWAP_EFFECT_DISCARD,
        Flags: 0,
    };

    let mut swap: Option<IDXGISwapChain> = None;
    let mut device = None;
    let mut context = None;
    D3D11CreateDeviceAndSwapChain(
        None::<&IDXGIAdapter>,
        D3D_DRIVER_TYPE_HARDWARE,
        HMODULE::default(),
        D3D11_CREATE_DEVICE_BGRA_SUPPORT,
        None,
        D3D11_SDK_VERSION,
        Some(&desc),
        Some(&mut swap),
        Some(&mut device),
        None,
        Some(&mut context),
    )?;

    let swap = swap.ok_or_else(|| windows::core::Error::from(E_FAIL))?;
    let vtable = *(swap.as_raw() as *const *const usize);
    hook_pair(*vtable.add(PRESENT_SLOT), *vtable.add(PRESENT1_SLOT))?;

    // Keep the dummy swapchain and device alive for the lifetime of the process.
    std::mem::forget(swap);
    std::mem::forget(device);
    std::mem::forget(context);
    crate::log::write("dummy swapchain ready, Present detoured");
    Ok(())
}

/// Detour the `Present` of the flip-model class, which is what every D3D12 game
/// and every modern D3D11 game presents through. A throwaway D3D12 device with a
/// flip swap chain gives that class without touching the game's own swap chain
/// creation, and its command queue carries the `ExecuteCommandLists` detour that
/// reveals the queue the overlay must draw on.
pub unsafe fn install_flip() -> windows::core::Result<()> {
    let mut device: Option<ID3D12Device> = None;
    D3D12CreateDevice(None, D3D_FEATURE_LEVEL_11_0, &mut device)?;
    let device = device.ok_or_else(|| windows::core::Error::from(E_FAIL))?;
    let queue: ID3D12CommandQueue = device.CreateCommandQueue(&D3D12_COMMAND_QUEUE_DESC {
        Type: D3D12_COMMAND_LIST_TYPE_DIRECT,
        ..Default::default()
    })?;

    let factory: IDXGIFactory2 = CreateDXGIFactory1()?;
    let hwnd = hidden_window()?;
    let desc = DXGI_SWAP_CHAIN_DESC1 {
        Width: 8,
        Height: 8,
        Format: DXGI_FORMAT_B8G8R8A8_UNORM,
        SampleDesc: DXGI_SAMPLE_DESC {
            Count: 1,
            Quality: 0,
        },
        BufferUsage: DXGI_USAGE_RENDER_TARGET_OUTPUT,
        BufferCount: 2,
        SwapEffect: DXGI_SWAP_EFFECT_FLIP_DISCARD,
        AlphaMode: DXGI_ALPHA_MODE_IGNORE,
        ..Default::default()
    };
    let swap: IDXGISwapChain1 = factory.CreateSwapChainForHwnd(&queue, hwnd, &desc, None, None)?;
    let vtable = *(swap.as_raw() as *const *const usize);
    hook_pair(*vtable.add(PRESENT_SLOT), *vtable.add(PRESENT1_SLOT))?;

    // The queue vtable is shared, so detouring it on our dummy queue reports the
    // game's queue the first time it submits work.
    {
        let queue_vtable = *(queue.as_raw() as *const *const usize);
        let execute = *queue_vtable.add(EXECUTE_COMMAND_LISTS_SLOT);
        let frozen = ThreadFreeze::new();
        let raw = retour::RawDetour::new(
            execute as *const (),
            execute_command_lists_detour as *const (),
        )
        .map_err(detour_error)?;
        raw.enable().map_err(detour_error)?;
        drop(frozen);
        EXECUTE_ORIGINAL.store(raw.trampoline() as *const () as usize, Ordering::SeqCst);
        std::mem::forget(raw);
    }

    std::mem::forget(swap);
    std::mem::forget(queue);
    std::mem::forget(device);
    crate::log::write("flip swapchain ready, Present and queue detoured");
    Ok(())
}

unsafe fn hidden_window() -> windows::core::Result<HWND> {
    CreateWindowExW(
        WINDOW_EX_STYLE(0),
        w!("STATIC"),
        w!("shortcut-news-overlay"),
        WINDOW_STYLE(0),
        0,
        0,
        8,
        8,
        None,
        None,
        None,
        None,
    )
}

/// Stop drawing. The detours stay in place (removing them would race a game
/// that is presenting right now) but every hook becomes a pass-through.
pub fn deactivate() {
    if !ACTIVE.swap(false, Ordering::SeqCst) {
        return;
    }
    if !DEACTIVATED.swap(true, Ordering::SeqCst) {
        crate::log::write("present hook deactivated");
    }
}

/// Hook the Present pair of one swap chain class, unless it is already hooked.
unsafe fn hook_pair(present: usize, present1: usize) -> windows::core::Result<()> {
    hook_one(
        &PRESENT_A,
        &PRESENT_B,
        present,
        present_a as *const (),
        present_b as *const (),
    )?;
    hook_one(
        &PRESENT1_A,
        &PRESENT1_B,
        present1,
        present1_a as *const (),
        present1_b as *const (),
    )?;
    ACTIVE.store(true, Ordering::SeqCst);
    Ok(())
}

unsafe fn hook_one(
    first: &HookSlot,
    second: &HookSlot,
    target: usize,
    detour_first: *const (),
    detour_second: *const (),
) -> windows::core::Result<()> {
    if target == 0 {
        return Ok(());
    }
    if first.target.load(Ordering::SeqCst) == target || second.target.load(Ordering::SeqCst) == target
    {
        return Ok(());
    }
    let (slot, detour) = if first.is_free() {
        (first, detour_first)
    } else if second.is_free() {
        (second, detour_second)
    } else {
        crate::log::write("present: both hook slots are taken");
        return Ok(());
    };
    // Every other thread is frozen while the prologue is rewritten: a thread
    // executing those bytes during the patch crashes the game (DD2 did exactly
    // that, at a different address every run).
    let frozen = ThreadFreeze::new();
    let raw = retour::RawDetour::new(target as *const (), detour).map_err(detour_error)?;
    raw.enable().map_err(detour_error)?;
    drop(frozen);
    slot.target.store(target, Ordering::SeqCst);
    slot.original
        .store(raw.trampoline() as *const () as usize, Ordering::SeqCst);
    std::mem::forget(raw);
    Ok(())
}

/// Suspends every other thread of the process until it is dropped.
struct ThreadFreeze {
    handles: Vec<windows::Win32::Foundation::HANDLE>,
}

impl ThreadFreeze {
    unsafe fn new() -> Self {
        use windows::Win32::System::Diagnostics::ToolHelp::{
            CreateToolhelp32Snapshot, Thread32First, Thread32Next, TH32CS_SNAPTHREAD,
            THREADENTRY32,
        };
        use windows::Win32::System::Threading::{
            GetCurrentProcessId, GetCurrentThreadId, OpenThread, SuspendThread,
            THREAD_SUSPEND_RESUME,
        };

        let mut handles = Vec::new();
        let Ok(snapshot) = CreateToolhelp32Snapshot(TH32CS_SNAPTHREAD, 0) else {
            return Self { handles };
        };
        let process = GetCurrentProcessId();
        let current = GetCurrentThreadId();
        let mut entry = THREADENTRY32 {
            dwSize: std::mem::size_of::<THREADENTRY32>() as u32,
            ..Default::default()
        };
        if Thread32First(snapshot, &mut entry).is_ok() {
            loop {
                if entry.th32OwnerProcessID == process && entry.th32ThreadID != current {
                    if let Ok(handle) = OpenThread(THREAD_SUSPEND_RESUME, false, entry.th32ThreadID) {
                        if SuspendThread(handle) != u32::MAX {
                            handles.push(handle);
                            continue;
                        }
                        let _ = windows::Win32::Foundation::CloseHandle(handle);
                    }
                }
                if Thread32Next(snapshot, &mut entry).is_err() {
                    break;
                }
            }
        }
        let _ = windows::Win32::Foundation::CloseHandle(snapshot);
        Self { handles }
    }
}

impl Drop for ThreadFreeze {
    fn drop(&mut self) {
        use windows::Win32::System::Threading::ResumeThread;
        for handle in self.handles.drain(..) {
            unsafe {
                let _ = ResumeThread(handle);
                let _ = windows::Win32::Foundation::CloseHandle(handle);
            }
        }
    }
}

/// The detour crate has its own error type; log it and answer with a plain
/// failure so the caller can keep using `windows::core::Result`.
fn detour_error(error: retour::Error) -> windows::core::Error {
    crate::log::write(&format!("detour error: {error}"));
    windows::core::Error::from(E_FAIL)
}

/// Draw one frame and then hand the call to the original function.
fn draw(this: *mut c_void) {
    if !ACTIVE.load(Ordering::SeqCst) {
        return;
    }
    if IN_PRESENT.with(|flag| flag.replace(true)) {
        return;
    }
    if !FIRST_HIT.swap(true, Ordering::SeqCst) {
        crate::log::write("present hook first hit");
    }
    let _ = std::panic::catch_unwind(|| unsafe {
        crate::render::on_present(this);
    });
    IN_PRESENT.with(|flag| flag.set(false));
}

fn call_present(slot: &HookSlot, this: *mut c_void, sync_interval: u32, flags: u32) -> HResult {
    let original = slot.original.load(Ordering::SeqCst);
    if original == 0 {
        return E_FAIL;
    }
    let original: PresentFn = unsafe { std::mem::transmute(original) };
    unsafe { original(this, sync_interval, flags) }
}

fn call_present1(
    slot: &HookSlot,
    this: *mut c_void,
    sync_interval: u32,
    flags: u32,
    parameters: *const c_void,
) -> HResult {
    let original = slot.original.load(Ordering::SeqCst);
    if original == 0 {
        return E_FAIL;
    }
    let original: Present1Fn = unsafe { std::mem::transmute(original) };
    unsafe { original(this, sync_interval, flags, parameters) }
}

unsafe extern "system" fn present_a(this: *mut c_void, sync_interval: u32, flags: u32) -> HResult {
    draw(this);
    call_present(&PRESENT_A, this, sync_interval, flags)
}

unsafe extern "system" fn present_b(this: *mut c_void, sync_interval: u32, flags: u32) -> HResult {
    draw(this);
    call_present(&PRESENT_B, this, sync_interval, flags)
}

unsafe extern "system" fn present1_a(
    this: *mut c_void,
    sync_interval: u32,
    flags: u32,
    parameters: *const c_void,
) -> HResult {
    draw(this);
    call_present1(&PRESENT1_A, this, sync_interval, flags, parameters)
}

unsafe extern "system" fn present1_b(
    this: *mut c_void,
    sync_interval: u32,
    flags: u32,
    parameters: *const c_void,
) -> HResult {
    draw(this);
    call_present1(&PRESENT1_B, this, sync_interval, flags, parameters)
}

unsafe extern "system" fn execute_command_lists_detour(
    this: *mut c_void,
    count: u32,
    lists: *const *mut c_void,
) {
    // Nothing but atomic stores: touching a queue object from inside its own
    // call (a QueryInterface, for instance) is what crashed DD2.
    if !this.is_null() {
        let ptr = this as usize;
        for slot in QUEUES.iter() {
            let current = slot.load(Ordering::SeqCst);
            if current == ptr {
                break;
            }
            if current == 0
                && slot
                    .compare_exchange(0, ptr, Ordering::SeqCst, Ordering::SeqCst)
                    .is_ok()
            {
                break;
            }
        }
    }
    let original = EXECUTE_ORIGINAL.load(Ordering::SeqCst);
    if original == 0 {
        return;
    }
    let original: ExecuteCommandListsFn = std::mem::transmute(original);
    original(this, count, lists);
}

/// Absolute vtable indices; `the_vtable_slots_match_the_hook` pins them.
const PRESENT_SLOT: usize = 8;
const PRESENT1_SLOT: usize = 22;
const EXECUTE_COMMAND_LISTS_SLOT: usize =
    std::mem::offset_of!(ID3D12CommandQueue_Vtbl, ExecuteCommandLists) / std::mem::size_of::<usize>();

#[cfg(test)]
mod tests {
    use super::{dx12_loaded, PRESENT1_SLOT, PRESENT_SLOT};
    use windows::Win32::Graphics::Dxgi::{IDXGISwapChain1_Vtbl, IDXGISwapChain_Vtbl};

    #[test]
    fn the_vtable_slots_match_the_hook() {
        assert_eq!(
            std::mem::offset_of!(IDXGISwapChain_Vtbl, Present),
            PRESENT_SLOT * std::mem::size_of::<usize>()
        );
        assert_eq!(
            std::mem::offset_of!(IDXGISwapChain1_Vtbl, Present1),
            PRESENT1_SLOT * std::mem::size_of::<usize>()
        );
    }

    #[test]
    fn a_plain_process_has_no_d3d12_runtime() {
        assert!(!dx12_loaded());
    }
}
