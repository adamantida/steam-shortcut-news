//! D3D12 present path.
//!
//! The toast picture is drawn by Direct2D into a bitmap (see `toast_image`) and
//! uploaded as a texture; a small pipeline of our own samples it into the back
//! buffer. Everything is recorded into our command list and submitted to the
//! game's own queue right before it presents, so the back buffer state is only
//! ever touched through normal barriers and no second device exists.
//!
//! D3D11On12 was tried first and removed the device in DD2 after a few frames,
//! which is why this path draws with plain D3D12.

use std::ffi::c_void;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;

use windows::core::{Interface, GUID};
use windows::Win32::Foundation::E_FAIL;
use windows::Win32::Graphics::Direct3D::D3D_PRIMITIVE_TOPOLOGY_TRIANGLELIST;
use windows::Win32::Graphics::Direct3D12::*;
use windows::Win32::Graphics::Dxgi::Common::{DXGI_FORMAT, DXGI_FORMAT_UNKNOWN, DXGI_SAMPLE_DESC};
use windows::Win32::Graphics::Dxgi::{IDXGISwapChain3, IDXGISwapChain3_Vtbl};

use crate::toast_image;

type GetDescFn = unsafe extern "system" fn(
    *mut c_void,
    *mut windows::Win32::Graphics::Dxgi::DXGI_SWAP_CHAIN_DESC,
) -> windows::core::HRESULT;
type GetLastPresentCountFn = unsafe extern "system" fn(*mut c_void, *mut u32) -> windows::core::HRESULT;
type GetBufferFn =
    unsafe extern "system" fn(*mut c_void, u32, *const GUID, *mut *mut c_void) -> windows::core::HRESULT;

const TOAST_FORMAT: DXGI_FORMAT = DXGI_FORMAT(87); // B8G8R8A8_UNORM
const FRAMES_IN_FLIGHT: u64 = 1;
/// Vtable slot of `IDXGISwapChain3::GetCurrentBackBufferIndex`.
const CURRENT_BACK_BUFFER_SLOT: usize =
    std::mem::offset_of!(IDXGISwapChain3_Vtbl, GetCurrentBackBufferIndex) / std::mem::size_of::<usize>();

struct Backend {
    device: ID3D12Device,
    queue: ID3D12CommandQueue,
    allocator: ID3D12CommandAllocator,
    list: ID3D12GraphicsCommandList,
    fence: ID3D12Fence,
    fence_value: u64,

    root_signature: ID3D12RootSignature,
    pipeline: ID3D12PipelineState,
    srv_heap: ID3D12DescriptorHeap,
    rtv_heap: ID3D12DescriptorHeap,
    texture: Option<(ID3D12Resource, u32, u32)>,
    /// True once the toast texture has been filled and is readable by the
    /// shader. Every later upload has to move it back to COPY_DEST first.
    texture_ready: bool,
    upload: Option<ID3D12Resource>,
    swapchain: usize,
    format: DXGI_FORMAT,
}

static BACKEND: Mutex<Option<Backend>> = Mutex::new(None);
/// When the last attempt to build a backend failed and how long to wait before
/// the next one. A game that is recreating its device fails once and recovers,
/// so a failure is retried after a pause instead of disabling the renderer for
/// the rest of the session.
static FAILED_AT: Mutex<Option<(std::time::Instant, std::time::Duration)>> = Mutex::new(None);
/// A failed `GetBuffer` repeats on every frame of every toast; log it once.
static BUFFER_WARNED: AtomicBool = AtomicBool::new(false);
/// Build stage reported when no captured queue can execute on the back buffer's
/// device. A device recreation is the only thing that produces it, and it is
/// also the stage that empties the captured queue table.
const QUEUE_STAGE: &str = "queue";
/// A recreation hands us the new queue only after the game submits on it again,
/// so the queue stage comes back almost immediately.
const QUEUE_RETRY_AFTER: std::time::Duration = std::time::Duration::from_millis(250);
/// How long to wait before trying to build a backend again after any other
/// failure.
const RETRY_AFTER: std::time::Duration = std::time::Duration::from_secs(10);

/// Draw one toast frame into a D3D12 swap chain. The return value answers "was
/// this a D3D12 swap chain", not "did we draw".
pub unsafe fn on_present(swapchain: *mut c_void) -> bool {
    if swapchain.is_null() {
        return false;
    }
    if let Ok(failed) = FAILED_AT.lock() {
        if let Some((at, delay)) = *failed {
            if at.elapsed() < delay {
                return true;
            }
        }
    }

    let vtable = *(swapchain as *const *const usize);
    let get_desc: GetDescFn = std::mem::transmute(*vtable.add(GET_DESC_SLOT));
    let mut desc: windows::Win32::Graphics::Dxgi::DXGI_SWAP_CHAIN_DESC = std::mem::zeroed();
    if get_desc(swapchain, &mut desc).is_err() || desc.BufferDesc.Width == 0 {
        return true;
    }
    let count = desc.BufferCount.max(1);
    let get_last: GetLastPresentCountFn =
        std::mem::transmute(*vtable.add(GET_LAST_PRESENT_COUNT_SLOT));
    let mut last = 0u32;
    let _ = get_last(swapchain, &mut last);
    let index = current_back_buffer(swapchain, vtable, last % count);

    let get_buffer: GetBufferFn = std::mem::transmute(*vtable.add(GET_BUFFER_SLOT));
    let mut resource_ptr: *mut c_void = std::ptr::null_mut();
    if get_buffer(swapchain, index, &ID3D12Resource::IID, &mut resource_ptr).is_err()
        || resource_ptr.is_null()
    {
        if !BUFFER_WARNED.swap(true, Ordering::SeqCst) {
            crate::log::write("dx12: GetBuffer on the back buffer failed, no toast this frame");
        }
        return true;
    }
    let backbuffer = ID3D12Resource::from_raw(resource_ptr);
    let size = (desc.BufferDesc.Width, desc.BufferDesc.Height);

    let mut guard = match BACKEND.lock() {
        Ok(guard) => guard,
        Err(poisoned) => poisoned.into_inner(),
    };
    let device_changed = match guard.as_ref() {
        Some(backend) => {
            // A game that applies graphics settings can recreate its device
            // while the swap chain wrapper keeps the same address, so the
            // device that owns the back buffer has to be checked as well.
            !backend.owns(&backbuffer)
        }
        None => false,
    };
    let stale = match guard.as_ref() {
        Some(backend) => {
            backend.swapchain != swapchain as usize
                || backend.format != desc.BufferDesc.Format
                || device_changed
        }
        None => true,
    };
    if stale {
        // The captured queues may belong to the device that just went away, but
        // they are not dropped here: the game has usually already submitted its
        // first frame on the new device, so its queue is in the table and
        // clearing would throw it away. A build that cannot use what the table
        // holds empties it itself (`Backend::new`) and reports the queue stage,
        // which is retried in 250 ms instead of the long pause.
        // The device is borrowed from the back buffer the game presented; the
        // overlay must never create a second one. This is the device the queue
        // and every resource of the backend have to belong to.
        let mut owner: Option<ID3D12Device> = None;
        if backbuffer.GetDevice(&mut owner).is_err() {
            return true;
        }
        let Some(game_device) = owner else {
            return true;
        };
        *guard = None;
        match Backend::new(swapchain, desc.BufferDesc.Format, &game_device) {
            Ok(backend) => {
                crate::log::write("dx12: backend ready");
                *guard = Some(backend);
                if let Ok(mut failed) = FAILED_AT.lock() {
                    *failed = None;
                }
            }
            Err((step, error)) => {
                crate::log::write(&format!("dx12 {step} failed: {error}"));
                let delay = retry_delay(step);
                if let Ok(mut failed) = FAILED_AT.lock() {
                    *failed = Some((std::time::Instant::now(), delay));
                }
                return true;
            }
        }
    }
    let Some(backend) = guard.as_mut() else {
        return true;
    };
    // Never block the game's present thread: if the GPU has not finished the
    // previous toast frame, skip this one. Blocking here is what turns a busy
    // GPU into a TDR (and a removed device).
    if backend.fence.GetCompletedValue() < backend.fence_value {
        return true;
    }
    // Paint the toast bitmap only when it is going to be uploaded: with no
    // toasts on screen this is the whole frame's work and it is skipped.
    let Some(image) = toast_image::render(size.0, size.1) else {
        return true;
    };

    match backend.draw(&backbuffer, &image, size) {
        Ok(()) => {
            crate::state::note_renderer("dx12");
        }
        Err(error) => {
            crate::log::write(&format!("dx12 draw failed: {error}"));
            *guard = None;
            // A failed draw can be a removed device: drop the captured queues
            // (their device may be gone) and pause rebuilds so one broken frame
            // cannot rebuild the backend every frame.
            crate::hook::clear_queues();
            if let Ok(mut failed) = FAILED_AT.lock() {
                *failed = Some((std::time::Instant::now(), RETRY_AFTER));
            }
        }
    }
    true
}

impl Backend {
    /// Build the renderer on the device that owns the back buffer and on the
    /// game's own direct queue. The overlay must never create a second device or
    /// queue: DD2 removes a device the overlay owns, and a queue from another
    /// device cannot execute our command lists.
    unsafe fn new(
        swapchain: *mut c_void,
        format: DXGI_FORMAT,
        device: &ID3D12Device,
    ) -> Result<Self, (&'static str, windows::core::Error)> {
        let queues = crate::hook::dx12_queues();
        let facts: Vec<(bool, Option<bool>)> = queues
            .iter()
            .map(|candidate| (queue_is_direct(candidate), queue_on_device(candidate, device)))
            .collect();
        let Some(index) = choose_queue(&facts) else {
            // No captured queue can execute on this device: the table holds the
            // queues of the device that just went away, or it is still empty
            // because the game has not submitted on the new device yet. The new
            // device's render queue needs one of those slots, so the table is
            // dropped here and the failure is reported as the queue stage.
            return Err(queue_stage_failure());
        };
        if facts[index].1 != Some(true) {
            static LOGGED: AtomicBool = AtomicBool::new(false);
            if !LOGGED.swap(true, Ordering::SeqCst) {
                crate::log::write(
                    "dx12: queue identity unverified, drawing on a captured direct queue",
                );
            }
        }
        let queue = queues[index].clone();

        let allocator: ID3D12CommandAllocator = device
            .CreateCommandAllocator(D3D12_COMMAND_LIST_TYPE_DIRECT)
            .map_err(|error| at("allocator", error))?;

        let mut root_desc = D3D12_ROOT_SIGNATURE_DESC::default();
        let mut table = D3D12_ROOT_PARAMETER::default();
        let mut range = D3D12_DESCRIPTOR_RANGE::default();
        let mut sampler = D3D12_STATIC_SAMPLER_DESC::default();
        configure_root(&mut root_desc, &mut table, &mut range, &mut sampler);
        let mut blob: Option<windows::Win32::Graphics::Direct3D::ID3DBlob> = None;
        let mut errors: Option<windows::Win32::Graphics::Direct3D::ID3DBlob> = None;
        D3D12SerializeRootSignature(
            &root_desc,
            D3D_ROOT_SIGNATURE_VERSION_1,
            &mut blob,
            Some(&mut errors),
        )
        .map_err(|error| at("root signature", error))?;
        let blob = blob.ok_or_else(|| at("root signature", windows::core::Error::from(E_FAIL)))?;
        let bytes = std::slice::from_raw_parts(blob.GetBufferPointer() as *const u8, blob.GetBufferSize());
        let root_signature: ID3D12RootSignature = device
            .CreateRootSignature(0, bytes)
            .map_err(|error| at("root signature", error))?;

        let vertex = crate::render::compile("vs_5_0", "VS").map_err(|error| at("vs", error))?;
        let pixel = crate::render::compile("ps_5_0", "PS").map_err(|error| at("ps", error))?;
        let pipeline = create_pipeline(device, &root_signature, &vertex, &pixel, format)
            .map_err(|error| at("pipeline", error))?;

        let list: ID3D12GraphicsCommandList = device
            .CreateCommandList(0, D3D12_COMMAND_LIST_TYPE_DIRECT, &allocator, None)
            .map_err(|error| at("command list", error))?;
        let _ = list.Close();

        let fence: ID3D12Fence = device
            .CreateFence(0, D3D12_FENCE_FLAG_NONE)
            .map_err(|error| at("fence", error))?;

        let srv_heap = create_heap(device, D3D12_DESCRIPTOR_HEAP_TYPE_CBV_SRV_UAV, 1, true)
            .map_err(|error| at("srv heap", error))?;
        let rtv_heap = create_heap(device, D3D12_DESCRIPTOR_HEAP_TYPE_RTV, 1, false)
            .map_err(|error| at("rtv heap", error))?;

        Ok(Self {
            device: device.clone(),
            queue,
            allocator,
            list,
            fence,
            fence_value: 0,

            root_signature,
            pipeline,
            srv_heap,
            rtv_heap,
            texture: None,
            texture_ready: false,
            upload: None,
            swapchain: swapchain as usize,
            format,
        })
    }

    /// True when the back buffer is still owned by the device this backend drew
    /// with. A game that applies graphics settings may replace its device while
    /// the swap chain object itself lives on.
    unsafe fn owns(&self, backbuffer: &ID3D12Resource) -> bool {
        let mut owner: Option<ID3D12Device> = None;
        if backbuffer.GetDevice(&mut owner).is_err() {
            return false;
        }
        owner
            .map(|owner| owner.as_raw() == self.device.as_raw())
            .unwrap_or(false)
    }

    unsafe fn draw(
        &mut self,
        backbuffer: &ID3D12Resource,
        image: &toast_image::ToastImage,
        size: (u32, u32),
    ) -> windows::core::Result<()> {
        // One reset, one list, one submission per frame. Resetting an
        // allocator while a list built from it is still on the GPU removes the
        // device, and the upload used to be submitted on its own.
        self.allocator.Reset()?;
        self.list.Reset(&self.allocator, None)?;

        self.upload_toast(image)?;

        let mut before = transition(backbuffer, D3D12_RESOURCE_STATE_PRESENT, D3D12_RESOURCE_STATE_RENDER_TARGET);
        self.list.ResourceBarrier(std::slice::from_ref(&before));
        release_transition(&mut before);

        let rtv = self.rtv_heap.GetCPUDescriptorHandleForHeapStart();
        self.device.CreateRenderTargetView(backbuffer, None, rtv);
        self.list.OMSetRenderTargets(1, Some(&rtv), false, None);
        self.list.RSSetViewports(&[D3D12_VIEWPORT {
            TopLeftX: 0.0,
            TopLeftY: 0.0,
            Width: size.0 as f32,
            Height: size.1 as f32,
            MinDepth: 0.0,
            MaxDepth: 1.0,
        }]);
        self.list.RSSetScissorRects(&[windows::Win32::Foundation::RECT {
            left: 0,
            top: 0,
            right: size.0 as i32,
            bottom: size.1 as i32,
        }]);
        self.list.SetGraphicsRootSignature(&self.root_signature);
        self.list.SetDescriptorHeaps(&[Some(self.srv_heap.clone())]);
        self.list.SetGraphicsRootDescriptorTable(0, self.srv_heap.GetGPUDescriptorHandleForHeapStart());
        self.list.SetPipelineState(&self.pipeline);
        // The pipeline state only names the topology *type*; the list has to
        // set the real topology or no vertices are assembled and nothing is
        // rasterised (a clear would still work, which makes this look like a
        // shader bug).
        self.list.IASetPrimitiveTopology(D3D_PRIMITIVE_TOPOLOGY_TRIANGLELIST);
        self.list.DrawInstanced(3, 1, 0, 0);

        let mut after = transition(backbuffer, D3D12_RESOURCE_STATE_RENDER_TARGET, D3D12_RESOURCE_STATE_PRESENT);
        self.list.ResourceBarrier(std::slice::from_ref(&after));
        release_transition(&mut after);
        self.list.Close()?;

        self.queue.ExecuteCommandLists(&[Some(self.list.cast::<ID3D12CommandList>()?)]);

        self.fence_value += FRAMES_IN_FLIGHT;
        self.queue.Signal(&self.fence, self.fence_value)?;
        Ok(())
    }

    unsafe fn upload_toast(&mut self, image: &toast_image::ToastImage) -> windows::core::Result<()> {
        let recreate = match &self.texture {
            Some((_, width, height)) => (*width, *height) != (image.width, image.height),
            None => true,
        };
        if recreate {
            self.texture = None;
            self.texture_ready = false;
            self.upload = None;
            let desc = D3D12_RESOURCE_DESC {
                Dimension: D3D12_RESOURCE_DIMENSION_TEXTURE2D,
                Width: image.width as u64,
                Height: image.height,
                DepthOrArraySize: 1,
                MipLevels: 1,
                Format: TOAST_FORMAT,
                SampleDesc: DXGI_SAMPLE_DESC { Count: 1, Quality: 0 },
                Layout: D3D12_TEXTURE_LAYOUT_UNKNOWN,
                Flags: D3D12_RESOURCE_FLAG_NONE,
                Alignment: 0,
            };
            let mut texture: Option<ID3D12Resource> = None;
            self.device.CreateCommittedResource(
                &D3D12_HEAP_PROPERTIES {
                    Type: D3D12_HEAP_TYPE_DEFAULT,
                    ..Default::default()
                },
                D3D12_HEAP_FLAG_NONE,
                &desc,
                D3D12_RESOURCE_STATE_COPY_DEST,
                None,
                &mut texture,
            )?;
            let texture = texture.ok_or_else(windows::core::Error::from_win32)?;
            self.texture = Some((texture.clone(), image.width, image.height));

            let row_pitch = (image.width * 4 + 255) & !255;
            let upload_size = (row_pitch as u64) * image.height as u64;
            let buffer = D3D12_RESOURCE_DESC {
                Dimension: D3D12_RESOURCE_DIMENSION_BUFFER,
                Width: upload_size,
                Height: 1,
                DepthOrArraySize: 1,
                MipLevels: 1,
                Format: DXGI_FORMAT_UNKNOWN,
                SampleDesc: DXGI_SAMPLE_DESC { Count: 1, Quality: 0 },
                Layout: D3D12_TEXTURE_LAYOUT_ROW_MAJOR,
                Flags: D3D12_RESOURCE_FLAG_NONE,
                Alignment: 0,
            };
            let mut upload: Option<ID3D12Resource> = None;
            self.device.CreateCommittedResource(
                &D3D12_HEAP_PROPERTIES {
                    Type: D3D12_HEAP_TYPE_UPLOAD,
                    ..Default::default()
                },
                D3D12_HEAP_FLAG_NONE,
                &buffer,
                D3D12_RESOURCE_STATE_GENERIC_READ,
                None,
                &mut upload,
            )?;
            self.upload = Some(upload.ok_or_else(windows::core::Error::from_win32)?);

            // The shader resource view follows the texture.
            let handle = self.srv_heap.GetCPUDescriptorHandleForHeapStart();
            self.device.CreateShaderResourceView(&texture, None, handle);
        }

        let (texture, _, _) = self.texture.as_ref().ok_or_else(windows::core::Error::from_win32)?;
        let upload = self.upload.as_ref().ok_or_else(windows::core::Error::from_win32)?;
        let row_pitch = (image.width * 4 + 255) & !255;

        let mut pointer: *mut c_void = std::ptr::null_mut();
        upload.Map(0, None, Some(&mut pointer))?;
        let pointer = pointer as *mut u8;
        for row in 0..image.height as usize {
            let source = &image.pixels[row * image.width as usize * 4..(row + 1) * image.width as usize * 4];
            std::ptr::copy_nonoverlapping(
                source.as_ptr(),
                pointer.add(row * row_pitch as usize),
                source.len(),
            );
        }
        upload.Unmap(0, None);

        if self.texture_ready {
            let mut to_copy = transition(
                texture,
                D3D12_RESOURCE_STATE_PIXEL_SHADER_RESOURCE,
                D3D12_RESOURCE_STATE_COPY_DEST,
            );
            self.list.ResourceBarrier(std::slice::from_ref(&to_copy));
            release_transition(&mut to_copy);
        }
        let mut destination = D3D12_TEXTURE_COPY_LOCATION {
            pResource: std::mem::ManuallyDrop::new(Some(texture.clone())),
            Type: D3D12_TEXTURE_COPY_TYPE_SUBRESOURCE_INDEX,
            Anonymous: D3D12_TEXTURE_COPY_LOCATION_0 { SubresourceIndex: 0 },
        };
        let mut source = D3D12_TEXTURE_COPY_LOCATION {
            pResource: std::mem::ManuallyDrop::new(Some(upload.clone())),
            Type: D3D12_TEXTURE_COPY_TYPE_PLACED_FOOTPRINT,
            Anonymous: D3D12_TEXTURE_COPY_LOCATION_0 {
                PlacedFootprint: D3D12_PLACED_SUBRESOURCE_FOOTPRINT {
                    Offset: 0,
                    Footprint: D3D12_SUBRESOURCE_FOOTPRINT {
                        Format: TOAST_FORMAT,
                        Width: image.width,
                        Height: image.height,
                        Depth: 1,
                        RowPitch: row_pitch,
                    },
                },
            },
        };
        self.list
            .CopyTextureRegion(&destination, 0, 0, 0, &source, None);
        // windows-rs keeps the COM pointers of these structs in `ManuallyDrop`,
        // so every barrier and copy location has to be released by hand or it
        // leaks a reference on the back buffer and on the toast texture.
        std::mem::ManuallyDrop::drop(&mut destination.pResource);
        std::mem::ManuallyDrop::drop(&mut source.pResource);
        let mut barrier = transition(texture, D3D12_RESOURCE_STATE_COPY_DEST, D3D12_RESOURCE_STATE_PIXEL_SHADER_RESOURCE);
        self.list.ResourceBarrier(std::slice::from_ref(&barrier));
        release_transition(&mut barrier);
        self.texture_ready = true;
        Ok(())
    }
}

impl Drop for Backend {
    fn drop(&mut self) {
        // Nothing to release by hand: every COM object drops with the struct.
    }
}

fn at(step: &'static str, error: windows::core::Error) -> (&'static str, windows::core::Error) {
    (step, error)
}

/// How long the renderer stays out of the frame after a build failed at
/// `stage`. The queue stage is the one a device recreation produces: the game
/// captures its new render queue on the next submit, so that attempt comes back
/// in a quarter of a second. Every other stage is a real failure and keeps the
/// long pause, so one broken frame cannot rebuild the backend every frame.
fn retry_delay(stage: &str) -> std::time::Duration {
    if stage == QUEUE_STAGE {
        QUEUE_RETRY_AFTER
    } else {
        RETRY_AFTER
    }
}

/// The queue stage failure: no captured queue can execute on the back buffer's
/// device. Those queues belong to the device that is gone (or the table is full
/// of them), so it is emptied before the error is returned: the new device's
/// render queue needs one of the slots.
fn queue_stage_failure() -> (&'static str, windows::core::Error) {
    crate::hook::clear_queues();
    at(QUEUE_STAGE, windows::core::Error::from(E_FAIL))
}

/// Which back buffer the next `Present` will flip to.
///
/// `IDXGISwapChain3::GetCurrentBackBufferIndex` answers this directly. A
/// proxy swap chain that only implements the base interface (Dragon's Dogma 2
/// does) fails the `QueryInterface`, and there `last present count % buffers`
/// is the same number: the counter is the number of presents made so far.
unsafe fn current_back_buffer(
    swapchain: *mut c_void,
    vtable: *const usize,
    fallback: u32,
) -> u32 {
    type QueryInterfaceFn =
        unsafe extern "system" fn(*mut c_void, *const GUID, *mut *mut c_void) -> windows::core::HRESULT;
    type GetIndexFn = unsafe extern "system" fn(*mut c_void) -> u32;
    type ReleaseFn = unsafe extern "system" fn(*mut c_void) -> u32;

    let query: QueryInterfaceFn = std::mem::transmute(*vtable);
    let mut raw: *mut c_void = std::ptr::null_mut();
    if query(swapchain, &IDXGISwapChain3::IID, &mut raw).is_err() || raw.is_null() {
        return fallback;
    }
    let chain = *(raw as *const *const usize);
    let get_index: GetIndexFn = std::mem::transmute(*chain.add(CURRENT_BACK_BUFFER_SLOT));
    let index = get_index(raw);
    let release: ReleaseFn = std::mem::transmute(*chain.add(2));
    release(raw);
    index
}

/// Whether a captured queue is a direct (render) queue.
fn queue_is_direct(queue: &ID3D12CommandQueue) -> bool {
    unsafe { queue.GetDesc().Type == D3D12_COMMAND_LIST_TYPE_DIRECT }
}

/// Whether a queue answers `GetDevice` with the back buffer's device. `None`
/// means the queue refused the query (a proxy queue); that is unknown, not a
/// mismatch.
fn queue_on_device(queue: &ID3D12CommandQueue, device: &ID3D12Device) -> Option<bool> {
    unsafe {
        let mut owner: Option<ID3D12Device> = None;
        if queue.GetDevice(&mut owner).is_err() {
            return None;
        }
        owner.map(|owner| owner.as_raw() == device.as_raw())
    }
}

/// Which captured queue to draw on, from `(is_direct, same_device)` facts.
/// The identity match wins; an unverified direct queue is the fallback (proxy
/// queues do not answer `GetDevice`). A queue that answers with another device
/// is never used: our command list belongs to the back buffer's device and a
/// foreign queue cannot execute it.
fn choose_queue(candidates: &[(bool, Option<bool>)]) -> Option<usize> {
    candidates
        .iter()
        .position(|candidate| candidate.0 && candidate.1 == Some(true))
        .or_else(|| {
            candidates
                .iter()
                .position(|candidate| candidate.0 && candidate.1.is_none())
        })
}

unsafe fn create_heap(
    device: &ID3D12Device,
    kind: D3D12_DESCRIPTOR_HEAP_TYPE,
    count: u32,
    shader_visible: bool,
) -> windows::core::Result<ID3D12DescriptorHeap> {
        let heap: ID3D12DescriptorHeap = device.CreateDescriptorHeap(&D3D12_DESCRIPTOR_HEAP_DESC {
            Type: kind,
            NumDescriptors: count,
            Flags: if shader_visible {
                D3D12_DESCRIPTOR_HEAP_FLAG_SHADER_VISIBLE
            } else {
                D3D12_DESCRIPTOR_HEAP_FLAG_NONE
            },
            NodeMask: 0,
        })?;
        Ok(heap)
}

fn transition(
    resource: &ID3D12Resource,
    before: D3D12_RESOURCE_STATES,
    after: D3D12_RESOURCE_STATES,
) -> D3D12_RESOURCE_BARRIER {
    D3D12_RESOURCE_BARRIER {
        Type: D3D12_RESOURCE_BARRIER_TYPE_TRANSITION,
        Flags: D3D12_RESOURCE_BARRIER_FLAG_NONE,
        Anonymous: D3D12_RESOURCE_BARRIER_0 {
            Transition: std::mem::ManuallyDrop::new(D3D12_RESOURCE_TRANSITION_BARRIER {
                pResource: std::mem::ManuallyDrop::new(Some(resource.clone())),
                Subresource: D3D12_RESOURCE_BARRIER_ALL_SUBRESOURCES,
                StateBefore: before,
                StateAfter: after,
            }),
        },
    }
}

/// windows-rs keeps the resource of a barrier inside a `ManuallyDrop` union
/// member, so a barrier that is not released by hand leaks one reference on
/// the resource it describes.
unsafe fn release_transition(barrier: &mut D3D12_RESOURCE_BARRIER) {
    let mut inner = std::mem::ManuallyDrop::take(&mut barrier.Anonymous.Transition);
    std::mem::ManuallyDrop::drop(&mut inner.pResource);
}

unsafe fn create_pipeline(
    device: &ID3D12Device,
    root: &ID3D12RootSignature,
    vertex: &[u8],
    pixel: &[u8],
    format: DXGI_FORMAT,
) -> windows::core::Result<ID3D12PipelineState> {
    let mut desc = D3D12_GRAPHICS_PIPELINE_STATE_DESC::default();
    desc.pRootSignature = std::mem::ManuallyDrop::new(Some(root.clone()));
    desc.VS = D3D12_SHADER_BYTECODE {
        pShaderBytecode: vertex.as_ptr() as *const c_void,
        BytecodeLength: vertex.len(),
    };
    desc.PS = D3D12_SHADER_BYTECODE {
        pShaderBytecode: pixel.as_ptr() as *const c_void,
        BytecodeLength: pixel.len(),
    };
    desc.BlendState.RenderTarget[0] = D3D12_RENDER_TARGET_BLEND_DESC {
        BlendEnable: true.into(),
        LogicOpEnable: false.into(),
        SrcBlend: D3D12_BLEND_ONE,
        DestBlend: D3D12_BLEND_INV_SRC_ALPHA,
        BlendOp: D3D12_BLEND_OP_ADD,
        SrcBlendAlpha: D3D12_BLEND_ONE,
        DestBlendAlpha: D3D12_BLEND_INV_SRC_ALPHA,
        BlendOpAlpha: D3D12_BLEND_OP_ADD,
        LogicOp: D3D12_LOGIC_OP_NOOP,
        RenderTargetWriteMask: D3D12_COLOR_WRITE_ENABLE_ALL.0 as u8,
    };
    desc.SampleMask = u32::MAX;
    desc.RasterizerState = D3D12_RASTERIZER_DESC {
        FillMode: D3D12_FILL_MODE_SOLID,
        CullMode: D3D12_CULL_MODE_NONE,
        FrontCounterClockwise: false.into(),
        DepthBias: 0,
        DepthBiasClamp: 0.0,
        SlopeScaledDepthBias: 0.0,
        DepthClipEnable: true.into(),
        MultisampleEnable: false.into(),
        AntialiasedLineEnable: false.into(),
        ForcedSampleCount: 0,
        ConservativeRaster: D3D12_CONSERVATIVE_RASTERIZATION_MODE_OFF,
    };
    desc.DepthStencilState.DepthEnable = false.into();
    desc.DepthStencilState.StencilEnable = false.into();
    desc.PrimitiveTopologyType = D3D12_PRIMITIVE_TOPOLOGY_TYPE_TRIANGLE;
    desc.NumRenderTargets = 1;
    desc.RTVFormats[0] = format;
    desc.SampleDesc = DXGI_SAMPLE_DESC {
        Count: 1,
        Quality: 0,
    };

    let pipeline: ID3D12PipelineState = device.CreateGraphicsPipelineState(&desc)?;
    Ok(pipeline)
}

fn configure_root(
    desc: &mut D3D12_ROOT_SIGNATURE_DESC,
    table: &mut D3D12_ROOT_PARAMETER,
    range: &mut D3D12_DESCRIPTOR_RANGE,
    sampler: &mut D3D12_STATIC_SAMPLER_DESC,
) {
    range.RangeType = D3D12_DESCRIPTOR_RANGE_TYPE_SRV;
    range.NumDescriptors = 1;
    range.BaseShaderRegister = 0;
    range.RegisterSpace = 0;
    range.OffsetInDescriptorsFromTableStart = 0;

    table.ParameterType = D3D12_ROOT_PARAMETER_TYPE_DESCRIPTOR_TABLE;
    table.ShaderVisibility = D3D12_SHADER_VISIBILITY_PIXEL;
    table.Anonymous = D3D12_ROOT_PARAMETER_0 {
        DescriptorTable: D3D12_ROOT_DESCRIPTOR_TABLE {
            NumDescriptorRanges: 1,
            pDescriptorRanges: range,
        },
    };

    sampler.Filter = D3D12_FILTER_MIN_MAG_MIP_LINEAR;
    sampler.AddressU = D3D12_TEXTURE_ADDRESS_MODE_CLAMP;
    sampler.AddressV = D3D12_TEXTURE_ADDRESS_MODE_CLAMP;
    sampler.AddressW = D3D12_TEXTURE_ADDRESS_MODE_CLAMP;
    sampler.MipLODBias = 0.0;
    sampler.MaxAnisotropy = 1;
    sampler.ComparisonFunc = D3D12_COMPARISON_FUNC_NEVER;
    sampler.BorderColor = D3D12_STATIC_BORDER_COLOR_TRANSPARENT_BLACK;
    sampler.MinLOD = 0.0;
    sampler.MaxLOD = f32::MAX;
    sampler.ShaderRegister = 0;
    sampler.RegisterSpace = 0;
    sampler.ShaderVisibility = D3D12_SHADER_VISIBILITY_PIXEL;

    desc.NumParameters = 1;
    desc.pParameters = table;
    desc.NumStaticSamplers = 1;
    desc.pStaticSamplers = sampler;
    desc.Flags = D3D12_ROOT_SIGNATURE_FLAG_ALLOW_INPUT_ASSEMBLER_INPUT_LAYOUT;
}

/// The swap chain is driven through raw vtable calls because a proxy swap chain
/// only answers the base interface; these indices are the contract with DXGI.
const GET_BUFFER_SLOT: usize = 9;
const GET_DESC_SLOT: usize = 12;
const GET_LAST_PRESENT_COUNT_SLOT: usize = 17;

#[cfg(test)]
mod tests {
    use super::{
        CURRENT_BACK_BUFFER_SLOT, GET_BUFFER_SLOT, GET_DESC_SLOT, GET_LAST_PRESENT_COUNT_SLOT,
        TOAST_FORMAT,
    };
    use windows::Win32::Graphics::Dxgi::Common::DXGI_FORMAT_B8G8R8A8_UNORM;
    use windows::Win32::Graphics::Dxgi::{IDXGISwapChain3_Vtbl, IDXGISwapChain_Vtbl};

    fn slot(field: usize) -> usize {
        field / std::mem::size_of::<usize>()
    }

    #[test]
    fn the_raw_swap_chain_slots_match_dxgi() {
        assert_eq!(
            slot(std::mem::offset_of!(IDXGISwapChain_Vtbl, GetBuffer)),
            GET_BUFFER_SLOT
        );
        assert_eq!(
            slot(std::mem::offset_of!(IDXGISwapChain_Vtbl, GetDesc)),
            GET_DESC_SLOT
        );
        assert_eq!(
            slot(std::mem::offset_of!(IDXGISwapChain_Vtbl, GetLastPresentCount)),
            GET_LAST_PRESENT_COUNT_SLOT
        );
        assert_eq!(
            slot(std::mem::offset_of!(IDXGISwapChain3_Vtbl, GetCurrentBackBufferIndex)),
            CURRENT_BACK_BUFFER_SLOT
        );
    }

    #[test]
    fn the_queue_policy_prefers_the_back_buffer_device() {
        use super::choose_queue;
        assert_eq!(choose_queue(&[]), None);
        assert_eq!(
            choose_queue(&[(true, Some(false)), (true, Some(true))]),
            Some(1),
            "the queue that answers GetDevice with the back buffer's device wins"
        );
        assert_eq!(
            choose_queue(&[(false, Some(true)), (true, Some(true))]),
            Some(1),
            "a compute queue is never the render queue"
        );
        assert_eq!(
            choose_queue(&[(true, None), (true, Some(false))]),
            Some(0),
            "an unverified direct queue beats one known to belong to another device"
        );
        assert_eq!(
            choose_queue(&[(true, Some(false))]),
            None,
            "a queue known to belong to another device is never used"
        );
        assert_eq!(choose_queue(&[(false, Some(true))]), None);
    }

    #[test]
    fn the_toast_bitmap_is_premultiplied_bgra() {
        // `toast_image` paints a WIC bitmap as premultiplied BGRA and the pixel
        // shader samples it without a swizzle, so the texture format must match.
        assert_eq!(TOAST_FORMAT, DXGI_FORMAT_B8G8R8A8_UNORM);
    }

    #[test]
    fn only_the_queue_stage_retries_in_a_quarter_of_a_second() {
        use super::{retry_delay, QUEUE_RETRY_AFTER, QUEUE_STAGE, RETRY_AFTER};
        assert_eq!(QUEUE_RETRY_AFTER, std::time::Duration::from_millis(250));
        assert_eq!(RETRY_AFTER, std::time::Duration::from_secs(10));
        assert_eq!(
            retry_delay(QUEUE_STAGE),
            QUEUE_RETRY_AFTER,
            "a device recreation must not leave the overlay dark for the long pause"
        );
        for stage in [
            "allocator",
            "root signature",
            "vs",
            "ps",
            "pipeline",
            "command list",
            "fence",
            "srv heap",
            "rtv heap",
        ] {
            assert_eq!(
                retry_delay(stage),
                RETRY_AFTER,
                "{stage} keeps the long pause"
            );
        }
    }

    #[test]
    fn the_queue_stage_empties_the_table_and_comes_back_quickly() {
        use super::{queue_stage_failure, retry_delay, QUEUE_RETRY_AFTER, QUEUE_STAGE};
        // The failure reported when no captured queue belongs to the back
        // buffer's device. The table is emptied before the error leaves, so the
        // game's next submit can fill it with the new device's queue instead of
        // finding every slot taken by a queue that is gone.
        let (stage, _) = queue_stage_failure();
        assert_eq!(stage, QUEUE_STAGE);
        assert_eq!(retry_delay(stage), QUEUE_RETRY_AFTER);
        assert!(crate::hook::dx12_queues().is_empty());
    }
}
