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
use std::sync::Mutex;
use windows::core::{w, Interface};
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

/// Publish a detour's trampoline before the detour is enabled.
///
/// `retour` builds the trampoline inside `RawDetour::new`, so it exists before
/// `enable` flips the patched prologue live; storing it afterwards leaves a
/// window in which the detour runs with no original to call. A `Present` in
/// that window answers `E_FAIL` (some engines treat a failed Present as device
/// loss) and an `ExecuteCommandLists` drops its command lists instead of
/// forwarding them. A failed enable clears the store again, so a caller that
/// retries starts from the same state.
fn publish_original<E, F>(original: &AtomicUsize, trampoline: usize, enable: F) -> Result<(), E>
where
    F: FnOnce() -> Result<(), E>,
{
    original.store(trampoline, Ordering::SeqCst);
    match enable() {
        Ok(()) => Ok(()),
        Err(error) => {
            original.store(0, Ordering::SeqCst);
            Err(error)
        }
    }
}

/// The `HookSlot` half of [`publish_original`]. The target is what `hook_one`
/// dedupes on, so it is published with the trampoline and cleared with it when
/// the enable fails: a slot that stayed marked as taken would turn the retry
/// into a silent no-op.
fn publish_slot<E, F>(
    slot: &HookSlot,
    target: usize,
    trampoline: usize,
    enable: F,
) -> Result<(), E>
where
    F: FnOnce() -> Result<(), E>,
{
    slot.target.store(target, Ordering::SeqCst);
    match publish_original(&slot.original, trampoline, enable) {
        Ok(()) => Ok(()),
        Err(error) => {
            slot.target.store(0, Ordering::SeqCst);
            Err(error)
        }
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
/// the one reference is taken there, inside the queue's own call, while `this`
/// is still alive. Several are kept because a title submits on a compute or copy
/// queue first and the renderer needs the direct one that owns the back buffer.
///
/// Lifetime rule: every captured queue is owned, not borrowed. `insert` takes
/// exactly one COM reference while the queue is alive inside its own call, and
/// `clear_queues` drops every reference when the game replaces its device. The
/// detour never calls `QueryInterface`, `GetDesc` or `GetDevice`, and the
/// renderer never turns a stored raw address back into an interface, so a queue
/// the game has already released cannot be used again.
const MAX_QUEUES: usize = 8;

/// Which raw addresses are captured, and in which slot. Kept apart from the COM
/// references so capacity, dedupe and clearing are testable without a device.
struct QueueSlots {
    slots: [usize; MAX_QUEUES],
}

impl QueueSlots {
    const fn new() -> Self {
        Self {
            slots: [0; MAX_QUEUES],
        }
    }

    /// Reserve a slot for a queue address. `None` means the address is already
    /// captured or the table is full; a duplicate must not add a second
    /// reference.
    fn reserve(&mut self, pointer: usize) -> Option<usize> {
        if pointer == 0 || self.slots.contains(&pointer) {
            return None;
        }
        let index = self.slots.iter().position(|slot| *slot == 0)?;
        self.slots[index] = pointer;
        Some(index)
    }

    fn clear(&mut self) {
        self.slots = [0; MAX_QUEUES];
    }
}

struct QueueTable {
    slots: QueueSlots,
    queues: [Option<ID3D12CommandQueue>; MAX_QUEUES],
}

impl QueueTable {
    const fn new() -> Self {
        Self {
            slots: QueueSlots::new(),
            queues: [const { None }; MAX_QUEUES],
        }
    }

    /// Take the one reference the table owns on a queue seen inside its own
    /// `ExecuteCommandLists` call. `clone` is an `AddRef` (an atomic increment),
    /// not a driver call, and the pointer is the live `this` of the call we are
    /// in, so the object cannot be gone yet.
    fn insert(&mut self, pointer: *mut c_void) -> bool {
        let Some(index) = self.slots.reserve(pointer as usize) else {
            return false;
        };
        let borrowed = unsafe { ID3D12CommandQueue::from_raw(pointer) };
        self.queues[index] = Some(borrowed.clone());
        std::mem::forget(borrowed);
        true
    }

    fn snapshot(&self) -> Vec<ID3D12CommandQueue> {
        self.queues.iter().flatten().cloned().collect()
    }

    fn clear(&mut self) {
        // Dropping the interfaces releases the references they own.
        self.queues = [const { None }; MAX_QUEUES];
        self.slots.clear();
    }
}

static QUEUES: Mutex<QueueTable> = Mutex::new(QueueTable::new());

thread_local! {
    static IN_PRESENT: Cell<bool> = Cell::new(false);
}

/// True once at least one Present class is hooked.
pub fn active() -> bool {
    ACTIVE.load(Ordering::SeqCst)
}

/// The D3D12 command queues seen so far. Each returned wrapper owns its own
/// reference and the caller releases it normally.
pub fn dx12_queues() -> Vec<ID3D12CommandQueue> {
    match QUEUES.lock() {
        Ok(table) => table.snapshot(),
        Err(poisoned) => poisoned.into_inner().snapshot(),
    }
}

/// Forget every captured queue. Called when a rebuild cannot use any queue the
/// table holds (the old queues belong to the device that is gone, and the new
/// one's queue needs a free slot) and when a draw fails.
pub fn clear_queues() {
    match QUEUES.lock() {
        Ok(mut table) => table.clear(),
        Err(poisoned) => poisoned.into_inner().clear(),
    }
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

/// Which dummy API builds the throwaway flip swap chain.
///
/// The flip-model `Present` is the same function address in D3D11 and D3D12, so
/// either dummy gives the hook class; only the command queue is D3D12-only.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum FlipBackend {
    /// A D3D12 device, queue and flip chain. Also detours
    /// `ExecuteCommandLists`, which is how the renderer learns the queue the
    /// game submits on.
    D3d12,
    /// A D3D11 device and flip chain. `Present` only: there is no D3D12 queue
    /// to capture on this path.
    D3d11,
}

impl FlipBackend {
    fn name(self) -> &'static str {
        match self {
            Self::D3d12 => "D3D12",
            Self::D3d11 => "D3D11",
        }
    }
}

/// The dummy APIs a flip-model install tries, in order.
///
/// D3D12 first because its queue carries the `ExecuteCommandLists` detour. D3D11
/// second, because `D3D12CreateDevice` fails on a pre-DX12 GPU, in a VM or on an
/// old laptop, and aborting there used to leave a modern D3D11 game with no
/// overlay at all while `hook::active()` still answered true.
const FLIP_BACKENDS: [FlipBackend; 2] = [FlipBackend::D3d12, FlipBackend::D3d11];

/// Whether a backend can also install the `ExecuteCommandLists` detour.
fn detours_queue(backend: FlipBackend) -> bool {
    matches!(backend, FlipBackend::D3d12)
}

/// Set `SHORTCUT_NEWS_NO_D3D12=1` to force the D3D11 fallback. It exists so the
/// fallback can be exercised on a machine that does have D3D12 (the demos and
/// the manual test beds use it); it is not a normal user setting.
fn d3d12_disabled() -> bool {
    std::env::var_os("SHORTCUT_NEWS_NO_D3D12").is_some_and(|value| !value.is_empty())
}

/// Detour the `Present` of the flip-model class, which is what every D3D12 game
/// and every modern D3D11 game presents through.
///
/// The `Present` hooks are installed for every backend; only the queue detour
/// depends on D3D12. A machine where no D3D12 device can be created still gets
/// the flip `Present` hook through the D3D11 dummy, so a modern D3D11 game keeps
/// its overlay instead of falling back to the legacy class alone.
pub unsafe fn install_flip() -> windows::core::Result<()> {
    let mut last = windows::core::Error::from(E_FAIL);
    for backend in FLIP_BACKENDS {
        if backend == FlipBackend::D3d12 && d3d12_disabled() {
            crate::log::write("flip: D3D12 dummy disabled by SHORTCUT_NEWS_NO_D3D12");
            continue;
        }
        let result = match backend {
            FlipBackend::D3d12 => install_flip_d3d12(),
            FlipBackend::D3d11 => install_flip_d3d11(),
        };
        match result {
            Ok(()) => {
                if !detours_queue(backend) {
                    crate::log::write("flip: no D3D12 queue detour on this machine");
                }
                return Ok(());
            }
            Err(error) => {
                crate::log::write(&format!(
                    "flip: {} dummy failed: {error}",
                    backend.name()
                ));
                last = error;
            }
        }
    }
    Err(last)
}

/// D3D12 dummy: device, queue and flip swap chain, plus the queue detour.
unsafe fn install_flip_d3d12() -> windows::core::Result<()> {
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

    // The queue detour is a bonus: the Present hook above is already installed,
    // so a failure here only costs the D3D12 renderer its queue and must not
    // make the caller tear the flip hook down or retry with the other backend.
    if let Err(error) = detour_queue(&queue) {
        crate::log::write(&format!("flip: queue detour failed: {error}"));
    }

    std::mem::forget(swap);
    std::mem::forget(queue);
    std::mem::forget(device);
    crate::log::write("flip swapchain ready, Present and queue detoured");
    Ok(())
}

/// Detour `ExecuteCommandLists` on the dummy queue's shared vtable.
unsafe fn detour_queue(queue: &ID3D12CommandQueue) -> windows::core::Result<()> {
    // The queue vtable is shared, so detouring it on our dummy queue reports the
    // game's queue the first time it submits work.
    let queue_vtable = *(queue.as_raw() as *const *const usize);
    let execute = *queue_vtable.add(EXECUTE_COMMAND_LISTS_SLOT);
    let frozen = ThreadFreeze::new();
    let raw = retour::RawDetour::new(
        execute as *const (),
        execute_command_lists_detour as *const (),
    )
    .map_err(detour_error)?;
    // Publish before enabling: the detour can run the instant the patch is
    // live, and a zero EXECUTE_ORIGINAL would drop that frame's command lists
    // instead of forwarding them. The frozen threads are resumed only after
    // the publish and the enable.
    let trampoline = raw.trampoline() as *const () as usize;
    publish_original(&EXECUTE_ORIGINAL, trampoline, || raw.enable().map_err(detour_error))?;
    debug_assert_eq!(EXECUTE_ORIGINAL.load(Ordering::SeqCst), trampoline);
    drop(frozen);
    std::mem::forget(raw);
    Ok(())
}

/// D3D11 fallback: a flip-model swap chain on a throwaway D3D11 device.
///
/// The flip-model `Present` class is the same one D3D12 uses, so this still
/// covers every flip-model game on a machine that cannot create a D3D12 device.
/// There is no D3D12 command queue here, so the queue detour is skipped and the
/// D3D12 renderer stays idle while D3D11 games draw normally.
unsafe fn install_flip_d3d11() -> windows::core::Result<()> {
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
        BufferCount: 2,
        OutputWindow: hwnd,
        Windowed: windows::core::BOOL(1),
        SwapEffect: DXGI_SWAP_EFFECT_FLIP_DISCARD,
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
    crate::log::write("flip swapchain ready (D3D11 dummy), Present detoured");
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
    // Publish before enabling: the detour can run the instant the prologue is
    // patched, and a zero original would answer E_FAIL. The frozen threads are
    // resumed only after the publish and the enable.
    let trampoline = raw.trampoline() as *const () as usize;
    publish_slot(slot, target, trampoline, || raw.enable().map_err(detour_error))?;
    debug_assert_eq!(slot.original.load(Ordering::SeqCst), trampoline);
    drop(frozen);
    std::mem::forget(raw);
    Ok(())
}

/// The thread ids a freeze must suspend: every thread of `process` except the
/// caller, each exactly once and in snapshot order.
///
/// The Win32 walk only fills the entry list, so the rule is testable without
/// suspending a live thread. (A live freeze test would suspend the other cargo
/// test threads and can deadlock on the allocator, so it is not included.)
fn freeze_targets(entries: &[(u32, u32)], process: u32, current: u32) -> Vec<u32> {
    entries
        .iter()
        .filter(|(owner, thread)| *owner == process && *thread != current)
        .map(|(_, thread)| *thread)
        .collect()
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

        let Ok(snapshot) = CreateToolhelp32Snapshot(TH32CS_SNAPTHREAD, 0) else {
            return Self {
                handles: Vec::new(),
            };
        };
        let process = GetCurrentProcessId();
        let current = GetCurrentThreadId();

        // Read the whole snapshot before suspending anything: every iteration
        // advances Thread32Next exactly once, so no thread is opened twice. The
        // 0.9.6 loop `continue`d after a successful SuspendThread, which skipped
        // the advance and re-suspended the same thread until the 127-count limit
        // (127 syscalls per thread, and a multi-second stall at load).
        let mut entries = Vec::new();
        let mut entry = THREADENTRY32 {
            dwSize: std::mem::size_of::<THREADENTRY32>() as u32,
            ..Default::default()
        };
        if Thread32First(snapshot, &mut entry).is_ok() {
            loop {
                entries.push((entry.th32OwnerProcessID, entry.th32ThreadID));
                if Thread32Next(snapshot, &mut entry).is_err() {
                    break;
                }
            }
        }
        let _ = windows::Win32::Foundation::CloseHandle(snapshot);

        // Reserve before suspending: allocating while every other thread is
        // frozen can deadlock on the allocator lock if a suspended thread holds
        // it, which would turn a short freeze into a hang.
        let mut handles = Vec::with_capacity(entries.len());
        for thread in freeze_targets(&entries, process, current) {
            let Ok(handle) = OpenThread(THREAD_SUSPEND_RESUME, false, thread) else {
                continue;
            };
            if SuspendThread(handle) != u32::MAX {
                handles.push(handle);
            } else {
                let _ = windows::Win32::Foundation::CloseHandle(handle);
            }
        }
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
    // One `AddRef` under the table lock and nothing else: touching a queue
    // object from inside its own call (a QueryInterface, for instance) is what
    // crashed DD2. The lock is held only for the insert.
    if !this.is_null() {
        let mut table = match QUEUES.lock() {
            Ok(table) => table,
            Err(poisoned) => poisoned.into_inner(),
        };
        let _ = table.insert(this);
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
    use super::{EXECUTE_COMMAND_LISTS_SLOT, PRESENT1_SLOT, PRESENT_SLOT};
    use windows::Win32::Graphics::Direct3D12::ID3D12CommandQueue_Vtbl;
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
        assert_eq!(
            std::mem::offset_of!(ID3D12CommandQueue_Vtbl, ExecuteCommandLists),
            EXECUTE_COMMAND_LISTS_SLOT * std::mem::size_of::<usize>()
        );
    }

    #[test]
    fn the_queue_capture_is_bounded_and_deduplicated() {
        use super::{QueueSlots, MAX_QUEUES};
        let mut slots = QueueSlots::new();
        assert_eq!(
            MAX_QUEUES, 8,
            "a full table would silently drop the render queue"
        );
        assert_eq!(slots.reserve(1), Some(0));
        assert_eq!(slots.reserve(1), None, "the same queue is captured once");
        for pointer in 2..=MAX_QUEUES {
            assert!(slots.reserve(pointer).is_some(), "slot for {pointer}");
        }
        assert_eq!(
            slots.reserve(MAX_QUEUES + 1),
            None,
            "a full table must not overwrite"
        );
        slots.clear();
        assert_eq!(
            slots.reserve(MAX_QUEUES + 1),
            Some(0),
            "clear() frees a slot for the new device"
        );
    }

    #[test]
    fn the_freeze_walk_suspends_each_thread_once() {
        use super::freeze_targets;
        // (owner process id, thread id), as a snapshot would report them.
        let entries = [(7, 700), (9, 900), (7, 701), (7, 100), (9, 901), (7, 702)];
        assert_eq!(
            freeze_targets(&entries, 7, 100),
            vec![700, 701, 702],
            "own-process threads except the caller, in snapshot order"
        );
        assert!(
            freeze_targets(&[], 7, 100).is_empty(),
            "an empty snapshot suspends nothing"
        );
        assert!(
            freeze_targets(&[(7, 100)], 7, 100).is_empty(),
            "a single-thread process suspends nothing"
        );
        // A 40-thread game yields 39 handles: the 0.9.6 loop skipped the
        // snapshot advance after a successful suspend and produced 39 x 127.
        let many: Vec<(u32, u32)> = (0..40).map(|id| (7, 1000 + id)).collect();
        assert_eq!(
            freeze_targets(&many, 7, 1000),
            (1001..1040).collect::<Vec<u32>>(),
            "one entry in, one suspend out"
        );
    }

    #[test]
    fn a_failed_enable_leaves_the_slot_free() {
        use super::{publish_slot, HookSlot};
        use std::sync::atomic::Ordering;

        let slot = HookSlot::new();
        let mut published_before_enable = false;
        let result: Result<(), ()> = publish_slot(&slot, 0x1000, 0x2000, || {
            // enable() runs only after the trampoline is visible to the detour.
            published_before_enable = slot.original.load(Ordering::SeqCst) == 0x2000;
            Err(())
        });
        assert!(
            published_before_enable,
            "the trampoline must be published before enable() runs"
        );
        assert!(result.is_err());
        assert!(slot.is_free(), "a failed enable must free the slot");
        assert_eq!(
            slot.target.load(Ordering::SeqCst),
            0,
            "a failed enable must forget the target"
        );
    }

    #[test]
    fn a_successful_enable_keeps_the_slot_published() {
        use super::{publish_slot, HookSlot};
        use std::sync::atomic::Ordering;

        let slot = HookSlot::new();
        let mut published_before_enable = false;
        let result: Result<(), ()> = publish_slot(&slot, 0x1000, 0x2000, || {
            published_before_enable = slot.original.load(Ordering::SeqCst) == 0x2000
                && slot.target.load(Ordering::SeqCst) == 0x1000;
            Ok(())
        });
        assert!(result.is_ok());
        assert!(
            published_before_enable,
            "target and trampoline are both visible before enable()"
        );
        assert!(!slot.is_free());
        assert_eq!(slot.original.load(Ordering::SeqCst), 0x2000);
        assert_eq!(slot.target.load(Ordering::SeqCst), 0x1000);
    }

    #[test]
    fn the_queue_trampoline_is_published_before_enable() {
        use super::publish_original;
        use std::sync::atomic::{AtomicUsize, Ordering};

        let original = AtomicUsize::new(0);
        let mut published_before_enable = false;
        let result: Result<(), ()> = publish_original(&original, 0x3000, || {
            published_before_enable = original.load(Ordering::SeqCst) == 0x3000;
            Err(())
        });
        assert!(
            published_before_enable,
            "EXECUTE_ORIGINAL must be set before enable() runs"
        );
        assert!(result.is_err());
        assert_eq!(
            original.load(Ordering::SeqCst),
            0,
            "a failed enable must clear the original again"
        );
    }

    #[test]
    fn a_machine_without_d3d12_still_hooks_the_flip_present_class() {
        use super::{FlipBackend, FLIP_BACKENDS};
        // The regression: `install_flip` returned early when `D3D12CreateDevice`
        // failed, so a modern D3D11 game on a pre-DX12 GPU ran with no overlay
        // at all while `hook::active()` still answered true.
        assert_eq!(
            FLIP_BACKENDS,
            [FlipBackend::D3d12, FlipBackend::D3d11],
            "D3D12 is preferred for its queue detour, D3D11 is the fallback"
        );
    }

    #[test]
    fn only_the_d3d12_backend_detours_the_queue() {
        use super::{detours_queue, FlipBackend};
        assert!(detours_queue(FlipBackend::D3d12));
        assert!(
            !detours_queue(FlipBackend::D3d11),
            "the D3D11 dummy has no D3D12 command queue to capture"
        );
    }
}
