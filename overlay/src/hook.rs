use std::ffi::c_void;
use std::sync::atomic::{AtomicUsize, Ordering};
use windows::core::{w, Interface};
use windows::Win32::Foundation::{E_FAIL, HMODULE};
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
use windows::Win32::System::Memory::{VirtualProtect, PAGE_PROTECTION_FLAGS, PAGE_READWRITE};
use windows::Win32::UI::WindowsAndMessaging::{CreateWindowExW, WINDOW_EX_STYLE, WINDOW_STYLE};

type PresentFn = unsafe extern "system" fn(*mut c_void, u32, DXGI_PRESENT) -> windows::core::HRESULT;

static ORIGINAL_PRESENT: AtomicUsize = AtomicUsize::new(0);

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
    *present_slot = present_hook as usize;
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

unsafe extern "system" fn present_hook(
    this: *mut c_void,
    sync_interval: u32,
    flags: DXGI_PRESENT,
) -> windows::core::HRESULT {
    use std::sync::atomic::AtomicBool;
    static HIT: AtomicBool = AtomicBool::new(false);
    if !HIT.swap(true, Ordering::SeqCst) {
        crate::log::write("present hook first hit");
    }
    let _ = std::panic::catch_unwind(|| {
        crate::render::on_present(this);
    });

    let original = ORIGINAL_PRESENT.load(Ordering::SeqCst);
    if original == 0 {
        return E_FAIL;
    }
    let original: PresentFn = std::mem::transmute(original);
    original(this, sync_interval, flags)
}
