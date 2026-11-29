use std::cell::Cell;
use std::ffi::c_void;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use windows::core::{w, Interface, PCWSTR};
use windows::Win32::Foundation::{E_FAIL, HMODULE, S_OK};
use windows::Win32::Graphics::Direct3D::D3D_DRIVER_TYPE_HARDWARE;
use windows::Win32::Graphics::Direct3D11::{
    D3D11CreateDeviceAndSwapChain, D3D11_CREATE_DEVICE_BGRA_SUPPORT, D3D11_SDK_VERSION,
};
use windows::Win32::Graphics::Dxgi::Common::{
    DXGI_FORMAT_B8G8R8A8_UNORM, DXGI_MODE_DESC, DXGI_SAMPLE_DESC,
};
use windows::Win32::Graphics::Dxgi::{
    IDXGIAdapter, IDXGISwapChain, DXGI_PRESENT, DXGI_SWAP_CHAIN_DESC, DXGI_SWAP_EFFECT_DISCARD,
    DXGI_USAGE_RENDER_TARGET_OUTPUT,
};
use windows::Win32::System::LibraryLoader::GetModuleHandleW;
use windows::Win32::System::Memory::{VirtualProtect, PAGE_PROTECTION_FLAGS, PAGE_READWRITE};
use windows::Win32::UI::WindowsAndMessaging::{CreateWindowExW, WINDOW_EX_STYLE, WINDOW_STYLE};

type PresentFn = unsafe extern "system" fn(*mut c_void, u32, DXGI_PRESENT) -> windows::core::HRESULT;

static ORIGINAL_PRESENT: AtomicUsize = AtomicUsize::new(0);
static SLOT: AtomicUsize = AtomicUsize::new(0);
static ACTIVE: AtomicBool = AtomicBool::new(false);
static DEACTIVATED: AtomicBool = AtomicBool::new(false);

thread_local! {
    static IN_PRESENT: Cell<bool> = Cell::new(false);
}

/// True when the host process already loaded a D3D12 runtime. The overlay only
/// draws through D3D11, so a D3D12 game must never receive our device or hook.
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

pub unsafe fn install() -> windows::core::Result<()> {
    let hwnd = CreateWindowExW(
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
    )?;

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
    let raw = swap.as_raw();
    let vtable = *(raw as *const *const usize);
    let present_slot = vtable.add(8) as *mut usize;

    let mut old = PAGE_PROTECTION_FLAGS(0);
    VirtualProtect(
        present_slot as *const c_void,
        std::mem::size_of::<usize>(),
        PAGE_READWRITE,
        &mut old,
    )?;
    ORIGINAL_PRESENT.store(*present_slot, Ordering::SeqCst);
    SLOT.store(present_slot as usize, Ordering::SeqCst);
    ACTIVE.store(true, Ordering::SeqCst);
    *present_slot = present_hook as *const () as usize;
    let mut restored = PAGE_PROTECTION_FLAGS(0);
    VirtualProtect(
        present_slot as *const c_void,
        std::mem::size_of::<usize>(),
        old,
        &mut restored,
    )?;

    // Keep the dummy swapchain and device alive for the lifetime of the process.
    std::mem::forget(swap);
    std::mem::forget(device);
    std::mem::forget(context);
    crate::log::write("dummy swapchain ready, Present patched");
    Ok(())
}

/// Stop drawing and put the original Present back when this is still our slot.
/// A second hook (for example REFramework) may have replaced the slot already;
/// in that case only the pass-through flag changes.
pub fn deactivate() {
    if !ACTIVE.swap(false, Ordering::SeqCst) {
        return;
    }

    let slot = SLOT.load(Ordering::SeqCst);
    if slot != 0 {
        unsafe {
            let slot_ptr = slot as *mut usize;
            if *slot_ptr == present_hook as *const () as usize {
                let original = ORIGINAL_PRESENT.load(Ordering::SeqCst);
                if original != 0 {
                    let mut old = PAGE_PROTECTION_FLAGS(0);
                    let _ = VirtualProtect(
                        slot_ptr as *const c_void,
                        std::mem::size_of::<usize>(),
                        PAGE_READWRITE,
                        &mut old,
                    );
                    *slot_ptr = original;
                    let mut restored = PAGE_PROTECTION_FLAGS(0);
                    let _ = VirtualProtect(
                        slot_ptr as *const c_void,
                        std::mem::size_of::<usize>(),
                        old,
                        &mut restored,
                    );
                }
            }
        }
    }

    if !DEACTIVATED.swap(true, Ordering::SeqCst) {
        crate::log::write("present hook deactivated");
    }
}

unsafe extern "system" fn present_hook(
    this: *mut c_void,
    sync_interval: u32,
    flags: DXGI_PRESENT,
) -> windows::core::HRESULT {
    static HIT: AtomicBool = AtomicBool::new(false);
    if !HIT.swap(true, Ordering::SeqCst) {
        crate::log::write("present hook first hit");
    }

    // A second entry on the same thread means another Present hook called back
    // through the vtable. Return instead of recursing into a stack overflow.
    if IN_PRESENT.with(|flag| flag.replace(true)) {
        return S_OK;
    }

    if ACTIVE.load(Ordering::SeqCst) {
        if dx12_loaded() {
            deactivate();
        } else {
            let _ = std::panic::catch_unwind(|| {
                crate::render::on_present(this);
            });
        }
    }

    let original = ORIGINAL_PRESENT.load(Ordering::SeqCst);
    let result = if original == 0 {
        E_FAIL
    } else {
        let original: PresentFn = std::mem::transmute(original);
        original(this, sync_interval, flags)
    };

    IN_PRESENT.with(|flag| flag.set(false));
    result
}
