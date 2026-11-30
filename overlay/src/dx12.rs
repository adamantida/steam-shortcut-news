//! D3D12 present path.
//!
//! A D3D12 swap chain answers `GetDevice(IDXGIDevice)` with `E_NOINTERFACE`, so
//! the D3D11 renderer in `render.rs` cannot touch it. Instead of writing a
//! second toast renderer this module builds a D3D11On12 device on top of the
//! game's own D3D12 device and command queue, wraps the current back buffer and
//! lets the existing D2D renderer composite into it. The wrapper submits its
//! work to the game's queue, so the overlay lands in the same frame the game is
//! about to present.
//!
//! Everything here is lazy: the device is only created when a toast is actually
//! on screen, and any failure drops the backend and leaves the game untouched.

use std::collections::HashMap;
use std::ffi::c_void;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::Mutex;

use windows::core::{Interface, IUnknown};
use windows::Win32::Foundation::E_FAIL;
use windows::Win32::Graphics::Direct3D11::{
    ID3D11Device, ID3D11DeviceContext, ID3D11RenderTargetView, ID3D11Resource, ID3D11Texture2D,
    D3D11_BIND_RENDER_TARGET, D3D11_CREATE_DEVICE_BGRA_SUPPORT,
};
use windows::Win32::Graphics::Direct3D11on12::{
    D3D11On12CreateDevice, ID3D11On12Device, D3D11_RESOURCE_FLAGS,
};
use windows::Win32::Graphics::Direct3D12::{
    ID3D12CommandQueue, ID3D12Device, ID3D12Resource, D3D12_COMMAND_LIST_TYPE_DIRECT,
    D3D12_COMMAND_QUEUE_DESC, D3D12_RESOURCE_STATE_PRESENT, D3D12_RESOURCE_STATE_RENDER_TARGET,
};
use windows::Win32::Graphics::Dxgi::{IDXGIDevice, IDXGISwapChain};

use crate::render::Renderer;

type GetDescFn = unsafe extern "system" fn(*mut c_void, *mut windows::Win32::Graphics::Dxgi::DXGI_SWAP_CHAIN_DESC) -> windows::core::HRESULT;
type GetLastPresentCountFn = unsafe extern "system" fn(*mut c_void, *mut u32) -> windows::core::HRESULT;
type GetBufferFn =
    unsafe extern "system" fn(*mut c_void, u32, *const windows::core::GUID, *mut *mut c_void) -> windows::core::HRESULT;

/// One wrapped back buffer. A flip-model swap chain rotates through several of
/// them, and each one needs its own D3D11 view and D2D target.
struct Wrapped {
    texture: ID3D11Texture2D,
    rtv: ID3D11RenderTargetView,
}

/// The D3D11On12 device and everything bound to the current swap chain size.
struct Backend {
    device: ID3D11Device,
    context: ID3D11DeviceContext,
    on12: ID3D11On12Device,
    renderer: Renderer,
    buffers: HashMap<u32, Wrapped>,
    size: (u32, u32),
    /// The swap chain the cached buffers belong to: a same-size recreation
    /// still invalidates them, and using a dead buffer removes the device.
    swapchain: usize,
}

static BACKEND: Mutex<Option<Backend>> = Mutex::new(None);

/// Draw one toast frame into a D3D12 swap chain. The return value answers "was
/// this a D3D12 swap chain", not "did we draw": a failed backend stays quiet but
/// must never make the caller deactivate the hook.
pub unsafe fn on_present(swapchain: *mut c_void) -> bool {
    trace("enter");
    if swapchain.is_null() {
        return false;
    }
    if DISABLED.load(Ordering::SeqCst) {
        return true;
    }

    trace("swapchain3");
    // DD2 hands us a proxy that answers neither IDXGISwapChain3 nor
    // IDXGISwapChain1, so the swap chain is driven through its raw vtable and
    // only the resource is a normal COM object.
    let vtable = *(swapchain as *const *const usize);
    let get_desc: GetDescFn = std::mem::transmute(*vtable.add(12));
    let mut desc: windows::Win32::Graphics::Dxgi::DXGI_SWAP_CHAIN_DESC = std::mem::zeroed();
    if get_desc(swapchain, &mut desc).is_err() || desc.BufferDesc.Width == 0 {
        return true;
    }
    let count = desc.BufferCount.max(1);
    let get_last: GetLastPresentCountFn = std::mem::transmute(*vtable.add(17));
    let mut last = 0u32;
    let _ = get_last(swapchain, &mut last);
    let index = last % count;
    trace(&format!(
        "desc count={} last={} index={} format={}",
        count, last, index, desc.BufferDesc.Format.0
    ));

    let get_buffer: GetBufferFn = std::mem::transmute(*vtable.add(9));
    let mut resource_ptr: *mut c_void = std::ptr::null_mut();
    if get_buffer(swapchain, index, &ID3D12Resource::IID, &mut resource_ptr).is_err()
        || resource_ptr.is_null()
    {
        trace("getbuffer failed");
        return true;
    }
    let resource = ID3D12Resource::from_raw(resource_ptr);

    let size = (desc.BufferDesc.Width, desc.BufferDesc.Height);

    let mut guard = match BACKEND.lock() {
        Ok(guard) => guard,
        Err(poisoned) => poisoned.into_inner(),
    };

    // A resize, a device change or a lost device invalidates every wrapped
    // buffer; rebuild instead of drawing into stale memory.
    let stale = match guard.as_ref() {
        Some(backend) => {
            backend.size != size
                || backend.swapchain != swapchain as usize
                || backend.device.GetDeviceRemovedReason().is_err()
        }
        None => true,
    };
    if stale {
        *guard = None;
        trace("creating backend");
        match Backend::new(&resource, size, swapchain) {
            Ok(backend) => {
                note(&format!(
                    "dx12: device ready size={}x{} format={}",
                    size.0, size.1, desc.BufferDesc.Format.0
                ));
                *guard = Some(backend);
            }
            Err((step, error)) => {
                warn_once(&INIT_WARNED, &format!("dx12 {step} failed: {error}"));
                DISABLED.store(true, Ordering::SeqCst);
                return true;
            }
        }
    }
    let Some(backend) = guard.as_mut() else {
        return true;
    };

    if !backend.buffers.contains_key(&index) {
        trace("wrap");
        match wrap(&backend.on12, &backend.device, &resource) {
            Ok(wrapped) => {
                backend.buffers.insert(index, wrapped);
            }
            Err(error) => {
                warn_once(&INIT_WARNED, &format!("dx12 wrap failed: {error}"));
                DISABLED.store(true, Ordering::SeqCst);
                *guard = None;
                return true;
            }
        }
    }
    let Some(wrapped) = backend.buffers.get(&index) else {
        return true;
    };
    let Ok(resource11) = wrapped.texture.cast::<ID3D11Resource>() else {
        return true;
    };

    trace("acquire");
    backend.on12.AcquireWrappedResources(&[Some(resource11.clone())]);
    trace("draw");
    let drawn = backend.renderer.draw(&wrapped.rtv, size.0, size.1);
    trace("release");
    backend.on12.ReleaseWrappedResources(&[Some(resource11)]);
    // D3D11On12 records its work into the game's queue; the flush hands the
    // commands over so the present that follows sees them.
    trace("flush");
    backend.context.Flush();

    match drawn {
        Ok(true) => {
            ATTEMPT.store(1, Ordering::SeqCst);
            crate::state::note_renderer("dx12");
        }
        Ok(false) => {}
        Err(error) => warn_once(&DRAW_WARNED, &format!("dx12 draw failed: {error}")),
    }
    true
}

impl Backend {
    /// Every failure carries the step that produced it so the log names the
    /// culprit instead of a bare HRESULT.
    unsafe fn new(
        resource: &ID3D12Resource,
        size: (u32, u32),
        swapchain: *mut c_void,
    ) -> Result<Self, (&'static str, windows::core::Error)> {
        trace("d3d12 device");
        let mut d3d12: Option<ID3D12Device> = None;
        resource.GetDevice(&mut d3d12).map_err(|error| at("device", error))?;
        let d3d12 = d3d12.ok_or_else(|| at("device", windows::core::Error::from(E_FAIL)))?;

        // D3D11On12 requires the queue and the back buffer to live on the same
        // device, and the queue has to be a direct one. Creating our own queue
        // is not an option: writing the back buffer from a second queue races
        // the game's frame and removes the device (DD2 died with 0x887A0005),
        // so an unusable queue means staying inert instead.
        let queue = crate::hook::dx12_queues()
            .into_iter()
            .find_map(|candidate| usable_queue(&candidate, &d3d12))
            .ok_or_else(|| at("queue", windows::core::Error::from(E_FAIL)))?;

        trace("11on12 device");
        let mut device: Option<ID3D11Device> = None;
        let mut context: Option<ID3D11DeviceContext> = None;
        D3D11On12CreateDevice(
            &d3d12,
            D3D11_CREATE_DEVICE_BGRA_SUPPORT.0,
            None,
            Some(&[Some(queue.cast::<IUnknown>().map_err(|error| at("queue", error))?)]),
            0,
            Some(&mut device),
            Some(&mut context),
            None,
        )
        .map_err(|error| at("11on12", error))?;
        let device = device.ok_or_else(|| at("11on12", windows::core::Error::from(E_FAIL)))?;
        let context = context.ok_or_else(|| at("11on12", windows::core::Error::from(E_FAIL)))?;
        trace("11on12 casts");
        let on12: ID3D11On12Device = device.cast().map_err(|error| at("on12", error))?;
        let dxgi: IDXGIDevice = device.cast().map_err(|error| at("dxgi", error))?;
        trace("d2d renderer");
        let renderer = Renderer::new(&dxgi, &device, &context).map_err(|error| at("d2d", error))?;

        Ok(Self {
            device,
            context,
            on12,
            renderer,
            buffers: HashMap::new(),
            size,
            swapchain: swapchain as usize,
        })
    }
}

fn at(step: &'static str, error: windows::core::Error) -> (&'static str, windows::core::Error) {
    (step, error)
}

/// The captured queue when it is a direct queue on `device`, otherwise None.
fn usable_queue(queue: &ID3D12CommandQueue, device: &ID3D12Device) -> Option<ID3D12CommandQueue> {
    unsafe {
        if queue.GetDesc().Type != D3D12_COMMAND_LIST_TYPE_DIRECT {
            return None;
        }
        let mut owner: Option<ID3D12Device> = None;
        if queue.GetDevice(&mut owner).is_err() {
            return None;
        }
        let owner = owner?;
        if owner.as_raw() != device.as_raw() {
            return None;
        }
        Some(queue.clone())
    }
}

/// Wrap one D3D12 back buffer as a D3D11 texture. The states are the ones the
/// back buffer has when the app calls Present: render target in, present out.
unsafe fn wrap(
    on12: &ID3D11On12Device,
    device: &ID3D11Device,
    resource: &ID3D12Resource,
) -> windows::core::Result<Wrapped> {
    // The flags are not optional in practice: a null pointer makes
    // CreateWrappedResource reject the back buffer with E_INVALIDARG.
    let flags = D3D11_RESOURCE_FLAGS {
        BindFlags: D3D11_BIND_RENDER_TARGET.0 as u32,
        ..Default::default()
    };
    let mut texture: Option<ID3D11Texture2D> = None;
    on12.CreateWrappedResource(
        resource,
        &flags,
        D3D12_RESOURCE_STATE_RENDER_TARGET,
        D3D12_RESOURCE_STATE_PRESENT,
        &mut texture,
    )?;
    let texture = texture.ok_or_else(windows::core::Error::from_win32)?;

    let mut rtv: Option<ID3D11RenderTargetView> = None;
    device.CreateRenderTargetView(&texture, None, Some(&mut rtv))?;
    let rtv = rtv.ok_or_else(windows::core::Error::from_win32)?;
    Ok(Wrapped { texture, rtv })
}

/// Borrow the game's swap chain without taking a reference we would release.
/// The hook only lends us the pointer, so the wrapper is forgotten after the
/// `cast` has added the reference we keep. `IDXGISwapChain3` is not always
/// available (DD2 answers the query with E_NOINTERFACE), so the base interface
/// is what we keep and the back buffer index is derived from the present count.
unsafe fn borrowed_swapchain(swapchain: *mut c_void) -> Option<IDXGISwapChain> {
    if swapchain.is_null() {
        return None;
    }
    let borrowed = IDXGISwapChain::from_raw(swapchain);
    let result = borrowed.cast::<IDXGISwapChain>().ok();
    std::mem::forget(borrowed);
    result
}

/// Index of the back buffer the game is about to present. DD2 hands us a proxy
/// that only implements the base `IDXGISwapChain`, so the description and the
/// present counter are the only things available.
fn current_index(swap: &IDXGISwapChain) -> u32 {
    unsafe {
        let count = swap.GetDesc().map(|desc| desc.BufferCount).unwrap_or(2).max(1);
        let last = swap.GetLastPresentCount().unwrap_or(0);
        last % count
    }
}

static INIT_WARNED: AtomicBool = AtomicBool::new(false);
static DRAW_WARNED: AtomicBool = AtomicBool::new(false);
/// One-shot step log: the first DX12 present writes every step it reaches, so a
/// crash leaves a readable breadcrumb in overlay.log.
static ATTEMPT: AtomicUsize = AtomicUsize::new(0);

fn trace(step: &str) {
    if ATTEMPT.load(Ordering::SeqCst) == 0 {
        crate::log::write(&format!("dx12 trace: {step}"));
    }
}
/// A backend that failed once is not retried every frame: the game keeps its
/// frame rate and the overlay stays quietly inert for the session.
static DISABLED: AtomicBool = AtomicBool::new(false);

fn warn_once(flag: &AtomicBool, message: &str) {
    if !flag.swap(true, Ordering::SeqCst) {
        crate::log::write(message);
    }
}

fn note(message: &str) {
    crate::log::write(message);
}
