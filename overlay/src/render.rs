use std::collections::HashMap;
use std::ffi::c_void;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::Instant;

use windows::core::{w, Interface, PCSTR, PCWSTR};
use windows::Win32::Foundation::D2DERR_RECREATE_TARGET;
use windows_numerics::{Matrix3x2, Vector2};
use windows::Win32::Graphics::Direct2D::Common::{
    D2D1_ALPHA_MODE_PREMULTIPLIED, D2D1_COLOR_F, D2D1_PIXEL_FORMAT, D2D_RECT_F,
};
use windows::Win32::Graphics::Direct2D::{
    D2D1_BITMAP_INTERPOLATION_MODE_LINEAR, D2D1CreateDevice, D2D1_ANTIALIAS_MODE_PER_PRIMITIVE,
    D2D1_BITMAP_OPTIONS_CANNOT_DRAW, D2D1_BITMAP_OPTIONS_TARGET, D2D1_BITMAP_PROPERTIES1,
    D2D1_DRAW_TEXT_OPTIONS_NONE, D2D1_DEVICE_CONTEXT_OPTIONS_NONE,
    D2D1_ELLIPSE, D2D1_ROUNDED_RECT, ID2D1Bitmap, ID2D1Bitmap1,
    ID2D1DeviceContext, ID2D1RenderTarget, ID2D1SolidColorBrush, ID2D1StrokeStyle,
};
use windows::Win32::Graphics::Direct3D::Fxc::D3DCompile;
use windows::Win32::Graphics::Direct3D::{
    D3D_PRIMITIVE_TOPOLOGY_TRIANGLELIST, ID3DBlob,
};
use windows::Win32::Graphics::Direct3D11::{
    D3D11_BLEND_DESC, D3D11_BLEND_ONE, D3D11_BLEND_INV_SRC_ALPHA, D3D11_BLEND_OP_ADD,
    D3D11_BIND_RENDER_TARGET, D3D11_BIND_SHADER_RESOURCE, D3D11_COMPARISON_NEVER,
    D3D11_CULL_NONE, D3D11_FILL_SOLID, D3D11_FILTER_MIN_MAG_MIP_LINEAR, D3D11_RASTERIZER_DESC,
    D3D11_RENDER_TARGET_BLEND_DESC, D3D11_SAMPLER_DESC, D3D11_TEXTURE2D_DESC,
    D3D11_TEXTURE_ADDRESS_CLAMP, D3D11_USAGE_DEFAULT, D3D11_VIEWPORT, ID3D11BlendState,
    ID3D11Device, ID3D11DeviceContext, ID3D11PixelShader, ID3D11RasterizerState,
    ID3D11RenderTargetView, ID3D11SamplerState, ID3D11ShaderResourceView, ID3D11Texture2D,
    ID3D11VertexShader,
};
use windows::Win32::Graphics::DirectWrite::{
    DWRITE_FONT_STRETCH_NORMAL, DWRITE_FONT_STYLE_NORMAL, DWRITE_FONT_WEIGHT_NORMAL,
    DWRITE_FONT_WEIGHT_SEMI_BOLD, DWRITE_PARAGRAPH_ALIGNMENT_NEAR,
    DWRITE_TEXT_ALIGNMENT_LEADING, DWRITE_TRIMMING, DWRITE_TRIMMING_GRANULARITY_CHARACTER,
    DWRITE_WORD_WRAPPING_WRAP, DWriteCreateFactory, DWRITE_FACTORY_TYPE_SHARED, IDWriteFactory,
    IDWriteInlineObject, IDWriteTextFormat, IDWriteTextLayout,
};
use windows::Win32::Graphics::Dxgi::Common::DXGI_FORMAT_B8G8R8A8_UNORM;
use windows::Win32::Graphics::Dxgi::{
    IDXGIDevice, IDXGISurface, IDXGISwapChain3, IDXGISwapChain3_Vtbl,
    DXGI_ERROR_DEVICE_REMOVED, DXGI_ERROR_DEVICE_RESET,
};
use windows::Win32::Graphics::Imaging::{
    CLSID_WICImagingFactory, GUID_WICPixelFormat32bppPBGRA, IWICImagingFactory,
    WICBitmapDitherTypeNone, WICBitmapPaletteTypeCustom, WICDecodeMetadataCacheOnLoad,
};
use windows::Win32::System::Com::{CoCreateInstance, CLSCTX_INPROC_SERVER};

use crate::state::{self, Toast};

const TOAST_W: f32 = 340.0;
const TOAST_H: f32 = 108.0;
const MARGIN: f32 = 16.0;
const GAP: f32 = 8.0;
const ICON: f32 = 48.0;

/// Decoded icons and laid-out text are expensive to build and identical from
/// frame to frame, so both are cached; the caps keep a long session from
/// pinning every icon and layout it ever drew.
pub(crate) const ICON_CACHE_CAP: usize = 16;
const TEXT_CACHE_CAP: usize = 24;

/// Appear: the card slides in from the right and scales up. Exit: it fades
/// and drifts a little further right.
const APPEAR_SECONDS: f32 = 0.42;
const EXIT_SECONDS: f32 = 0.24;
const SLIDE_PX: f32 = 34.0;
const EXIT_SLIDE_PX: f32 = 10.0;
const SCALE_FROM: f32 = 0.96;
const ICON_FROM: f32 = 0.86;

/// Stack reflow: how fast a toast eases into its slot, and the longest frame
/// step it accepts, so a hitch cannot teleport the stack.
const REFLOW_RATE: f32 = 20.0;
const MAX_FRAME_SECONDS: f32 = 0.1;

/// Rare treatment: ten thin gold rays and a ring behind the icon. The rays
/// keep turning for the whole toast, so the halo never freezes.
const RAY_COUNT: usize = 10;
const RAY_INNER: f32 = 24.0;
const RAY_LENGTH_FROM: f32 = 26.0;
const RAY_LENGTH_TO: f32 = 40.0;
const RAY_WIDTH: f32 = 2.0;
/// The halo blooms once over this long and then holds its steady alpha; the
/// card alpha fades it out on the way out.
const RAY_FADE_SECONDS: f32 = 0.6;
const RAY_ALPHA: f32 = 0.22;
/// Degrees per second: a full turn takes about 18 s.
const RAY_TURN_PER_SECOND: f32 = 20.0;

/// The ring turns the other way (a full turn in about 24 s) and breathes.
const RING_RADIUS: f32 = 31.0;
const RING_WIDTH: f32 = 1.5;
const RING_TURN_PER_SECOND: f32 = -15.0;
/// A closed circle would hide the turn, so the ring is drawn as dashes.
const RING_DASHES: usize = 6;
const RING_DASH_FILL: f32 = 0.45;
const RING_PULSE_SECONDS: f32 = 1.8;
const RING_ALPHA_BASE: f32 = 0.18;
const RING_ALPHA_SWING: f32 = 0.08;

/// Soft static ring that keeps the halo grounded under the moving parts.
const SOFT_RING_RADIUS: f32 = 26.0;
const SOFT_RING_TONE: f32 = 0.35;

/// Direct2D identity transform, restored after each card.
const IDENTITY: Matrix3x2 = Matrix3x2 {
    M11: 1.0,
    M12: 0.0,
    M21: 0.0,
    M22: 1.0,
    M31: 0.0,
    M32: 0.0,
};

/// Toast palette, built in const context. The card is a true neutral black:
/// every channel is identical, so it cannot pick up the blue cast the old fill
/// had, and it matches the client's neutral surfaces.
const CARD_FILL: D2D1_COLOR_F = rgba(0.063, 0.063, 0.063, 0.97);
const CARD_BORDER: D2D1_COLOR_F = rgba(1.0, 1.0, 1.0, 0.08);
const CAPTION: D2D1_COLOR_F = rgba(0.60, 0.60, 0.60, 1.0);
const DESCRIPTION: D2D1_COLOR_F = rgba(0.73, 0.73, 0.73, 1.0);
const FOOTER: D2D1_COLOR_F = rgba(0.56, 0.56, 0.56, 1.0);

/// The rare halo's gold. It is the only warm colour in the toast and it is
/// drawn behind the icon, so the neutral palette above stays neutral.
const GOLD_RAY: D2D1_COLOR_F = rgba(0.894, 0.655, 0.290, 1.0);

/// Soft drop shadow, drawn widest-last: (spread per side, downward offset,
/// alpha). The largest spread (8.0) stays below `MARGIN` (16.0), so the screen
/// edge never cuts the shadow off.
const SHADOW_LAYERS: [(f32, f32, f32); 4] = [
    (2.0, 2.0, 0.10),
    (4.0, 3.0, 0.07),
    (6.0, 5.0, 0.045),
    (8.0, 7.0, 0.03),
];

/// A tiny bounded cache: newest at the back, evicting the oldest on insert.
/// Decoded icons and laid-out toast text are expensive to build and identical
/// from frame to frame, so a present must find them here instead of rebuilding.
pub(crate) struct LruCache<K, V> {
    entries: Vec<(K, V)>,
    capacity: usize,
}

impl<K, V> LruCache<K, V> {
    pub(crate) fn new(capacity: usize) -> Self {
        Self {
            entries: Vec::new(),
            capacity,
        }
    }
}

impl<K: PartialEq, V: Clone> LruCache<K, V> {
    /// The value for the first key the predicate matches, refreshed to most
    /// recently used.
    pub(crate) fn find(&mut self, matches: impl Fn(&K) -> bool) -> Option<V> {
        let index = self.entries.iter().position(|(key, _)| matches(key))?;
        let entry = self.entries.remove(index);
        let value = entry.1.clone();
        self.entries.push(entry);
        Some(value)
    }

    /// Store a value, evicting the least recently used entry when full.
    pub(crate) fn insert(&mut self, key: K, value: V) {
        if self.capacity == 0 {
            return;
        }
        if let Some(index) = self.entries.iter().position(|(existing, _)| *existing == key) {
            self.entries.remove(index);
        }
        while self.entries.len() >= self.capacity {
            self.entries.remove(0);
        }
        self.entries.push((key, value));
    }

    #[cfg(test)]
    pub(crate) fn len(&self) -> usize {
        self.entries.len()
    }
}

pub(crate) struct Renderer {
    d2d: ID2D1DeviceContext,
    dwrite: IDWriteFactory,
    wic: IWICImagingFactory,
    /// The three DirectWrite formats plus the laid-out toast text.
    text: ToastText,
    icons: LruCache<PathBuf, ID2D1Bitmap>,
    /// Bottom offset of every toast on screen, keyed by its creation time.
    /// Easing these is what makes the stack reflow instead of jump.
    offsets: HashMap<Instant, f32>,
    last_frame: Option<Instant>,
    device: ID3D11Device,
    context: ID3D11DeviceContext,
    overlay_texture: Option<ID3D11Texture2D>,
    overlay_srv: Option<ID3D11ShaderResourceView>,
    overlay_target: Option<ID2D1Bitmap1>,
    overlay_size: (u32, u32),
    vertex_shader: ID3D11VertexShader,
    pixel_shader: ID3D11PixelShader,
    sampler: ID3D11SamplerState,
    blend: ID3D11BlendState,
    raster: ID3D11RasterizerState,
}

unsafe impl Send for Renderer {}

static RENDERER: Mutex<Option<Renderer>> = Mutex::new(None);

const SHADER: &str = r#"
struct VSOut { float4 pos : SV_Position; float2 uv : TEXCOORD0; };
VSOut VS(uint id : SV_VertexID) {
    float2 p = float2((id << 1) & 2, id & 2);
    VSOut o;
    o.pos = float4(p * float2(2.0, -2.0) + float2(-1.0, 1.0), 0.0, 1.0);
    o.uv = p;
    return o;
}
Texture2D tex : register(t0);
SamplerState smp : register(s0);
float4 PS(VSOut i) : SV_Target {
    return tex.Sample(smp, i.uv);
}
"#;

type HResult = windows::core::HRESULT;
type GetDeviceFn = unsafe extern "system" fn(*mut c_void, *const windows::core::GUID, *mut *mut c_void) -> HResult;
type QueryFn = unsafe extern "system" fn(*mut c_void, *const windows::core::GUID, *mut *mut c_void) -> HResult;
type GetBufferFn = unsafe extern "system" fn(*mut c_void, u32, *const windows::core::GUID, *mut *mut c_void) -> HResult;
type GetSurfaceDescFn = unsafe extern "system" fn(*mut c_void, *mut windows::Win32::Graphics::Dxgi::DXGI_SURFACE_DESC) -> HResult;
type GetSwapChainDescFn = unsafe extern "system" fn(*mut c_void, *mut windows::Win32::Graphics::Dxgi::DXGI_SWAP_CHAIN_DESC) -> HResult;
type GetLastPresentCountFn = unsafe extern "system" fn(*mut c_void, *mut u32) -> HResult;
type GetBackBufferIndexFn = unsafe extern "system" fn(*mut c_void) -> u32;
type ReleaseFn = unsafe extern "system" fn(*mut c_void) -> u32;

/// `IDXGISwapChain` vtable slots the back-buffer pick reads.
const SWAPCHAIN_GET_DESC_SLOT: usize = 12;
const SWAPCHAIN_LAST_PRESENT_SLOT: usize = 17;
/// `IDXGISwapChain3::GetCurrentBackBufferIndex`, from the generated vtable.
const CURRENT_BACK_BUFFER_SLOT: usize =
    std::mem::offset_of!(IDXGISwapChain3_Vtbl, GetCurrentBackBufferIndex) / std::mem::size_of::<usize>();

unsafe fn vtable_entry(ptr: *mut c_void, index: usize) -> usize {
    let vtable = *(ptr as *const *const usize);
    *vtable.add(index)
}

pub unsafe fn on_present(swapchain: *mut c_void) {
    if swapchain.is_null() {
        return;
    }

    // The renderer costs a device and a shader compile. A game that never
    // unlocks anything must not pay for it, and the gate must not clone the
    // toast queue on every present.
    if !state::has_active_toasts() {
        return;
    }

    // A DXGI device is not proof of D3D11: a D3D12 swap chain answers the
    // IDXGIDevice query as well, but the object is not an ID3D11Device. Only
    // the cast decides, and a real D3D11 swap chain never falls through.
    if let Some(dxgi) = swapchain_dxgi_device(swapchain) {
        if let Ok(device) = dxgi.cast::<ID3D11Device>() {
            draw_d3d11(swapchain, &dxgi, &device);
            return;
        }
    }

    if state::dx12_enabled() && crate::dx12::on_present(swapchain) {
        return;
    }

    static UNKNOWN: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
    if !UNKNOWN.swap(true, std::sync::atomic::Ordering::SeqCst) {
        crate::log::write("present: unknown swapchain device, overlay disabled");
    }
    crate::hook::deactivate();
}

/// True when the cached renderer was built for the device the swap chain
/// presents with. A game that recreates its D3D11 device, or a second swap chain
/// on another device, cannot draw with the cached D2D context: the render target
/// view and the D2D bitmap both belong to the old device, so every frame fails
/// until the renderer is rebuilt.
fn device_matches(cached: usize, current: usize) -> bool {
    cached != 0 && cached == current
}

/// True when an `HRESULT` means the device behind the renderer is gone, so the
/// only recovery is to drop the renderer and rebuild it on the next Present.
/// `EndDraw` answers `D2DERR_RECREATE_TARGET` after a device reset or removal.
/// A transient failure must not thrash the D2D device, so nothing else matches.
fn should_recreate(code: i32) -> bool {
    code == D2DERR_RECREATE_TARGET.0
        || code == DXGI_ERROR_DEVICE_REMOVED.0
        || code == DXGI_ERROR_DEVICE_RESET.0
}

/// Which back buffer `Present` is about to flip. A flip-model chain rotates
/// its buffers, so `GetBuffer(0)` is not the presented one: drawing there
/// flickers or is lost. `IDXGISwapChain3` answers directly; a proxy chain that
/// only implements the base interface falls back to the present counter, and a
/// chain that answers neither stays on buffer 0 like before.
unsafe fn current_back_buffer_index(swapchain: *mut c_void) -> u32 {
    let get_desc: GetSwapChainDescFn =
        std::mem::transmute(vtable_entry(swapchain, SWAPCHAIN_GET_DESC_SLOT));
    let mut desc: windows::Win32::Graphics::Dxgi::DXGI_SWAP_CHAIN_DESC = std::mem::zeroed();
    let (last_present, buffers) = if get_desc(swapchain, &mut desc).is_ok() {
        let get_last: GetLastPresentCountFn =
            std::mem::transmute(vtable_entry(swapchain, SWAPCHAIN_LAST_PRESENT_SLOT));
        let mut last = 0u32;
        let _ = get_last(swapchain, &mut last);
        (last, desc.BufferCount)
    } else {
        (0, 0)
    };
    let query: QueryFn = std::mem::transmute(vtable_entry(swapchain, 0));
    let mut raw: *mut c_void = std::ptr::null_mut();
    let current = if query(swapchain, &IDXGISwapChain3::IID, &mut raw).is_ok() && !raw.is_null() {
        let vtable = *(raw as *const *const usize);
        let get_index: GetBackBufferIndexFn =
            std::mem::transmute(*vtable.add(CURRENT_BACK_BUFFER_SLOT));
        let index = get_index(raw);
        let release: ReleaseFn = std::mem::transmute(*vtable.add(2));
        release(raw);
        Some(index)
    } else {
        None
    };
    back_buffer_index(current, last_present, buffers)
}

/// Pick the back buffer from what the swap chain can answer. A live
/// `GetCurrentBackBufferIndex` wins; otherwise the present counter modulo the
/// buffer count is the same number; a chain that answers neither stays on 0.
fn back_buffer_index(current: Option<u32>, last_present: u32, buffers: u32) -> u32 {
    match current {
        Some(index) => index,
        None if buffers == 0 => 0,
        None => last_present % buffers,
    }
}

unsafe fn draw_d3d11(swapchain: *mut c_void, dxgi: &IDXGIDevice, device: &ID3D11Device) {
    let Ok(d3d_context) = device.GetImmediateContext() else { return };

    let get_buffer: GetBufferFn = std::mem::transmute(vtable_entry(swapchain, 9));
    let mut surface_ptr: *mut c_void = std::ptr::null_mut();
    let hr = get_buffer(
        swapchain,
        current_back_buffer_index(swapchain),
        &IDXGISurface::IID,
        &mut surface_ptr,
    );
    if hr.is_err() || surface_ptr.is_null() {
        return;
    }
    let surface = IDXGISurface::from_raw(surface_ptr);

    let get_desc: GetSurfaceDescFn = std::mem::transmute(vtable_entry(surface_ptr, 8));
    let mut desc: windows::Win32::Graphics::Dxgi::DXGI_SURFACE_DESC = std::mem::zeroed();
    let hr = get_desc(surface_ptr, &mut desc);
    if hr.is_err() || desc.Width == 0 || desc.Height == 0 {
        return;
    }

    let mut guard = match RENDERER.lock() {
        Ok(guard) => guard,
        Err(poisoned) => poisoned.into_inner(),
    };

    // A game that recreates its device (an alt-tab device reset, a second swap
    // chain on another device) leaves the cached D2D context on the old device:
    // the render target view and the D2D bitmap both belong to it, so every
    // frame would fail. Drop the renderer and rebuild it on this device.
    let stale = guard.as_ref().is_some_and(|renderer| {
        !device_matches(
            renderer.device.as_raw() as usize,
            device.as_raw() as usize,
        )
    });
    if stale {
        *guard = None;
        crate::log::write("D2D renderer rebuilt after a device change");
    }

    if guard.is_none() {
        match Renderer::new(dxgi, device, &d3d_context) {
            Ok(renderer) => *guard = Some(renderer),
            Err(error) => {
                crate::log::write(&format!("D2D init failed: {error}"));
                return;
            }
        }
    }

    let query: QueryFn = std::mem::transmute(vtable_entry(surface_ptr, 0));
    let mut texture_ptr: *mut c_void = std::ptr::null_mut();
    let hr = query(surface_ptr, &ID3D11Texture2D::IID, &mut texture_ptr);
    if hr.is_err() || texture_ptr.is_null() {
        return;
    }
    let backbuffer = ID3D11Texture2D::from_raw(texture_ptr);
    // The texture owns its own reference; the surface was only needed for the
    // raw vtable calls above.
    drop(surface);

    let mut rtv: Option<ID3D11RenderTargetView> = None;
    let rtv_error = {
        let Some(renderer) = guard.as_mut() else { return };
        renderer
            .device
            .CreateRenderTargetView(&backbuffer, None, Some(&mut rtv))
            .err()
    };
    if let Some(error) = rtv_error {
        if should_recreate(error.code().0) {
            *guard = None;
            crate::log::write(&format!("D2D renderer dropped after device loss: {error}"));
        } else {
            log_draw_failure("rtv", &format!("rtv failed: {error}"));
        }
        return;
    }
    let Some(rtv) = rtv else { return };

    let drawn = {
        let Some(renderer) = guard.as_mut() else { return };
        renderer.draw(&rtv, desc.Width, desc.Height)
    };
    match drawn {
        Ok(true) => state::note_renderer("dx11"),
        Ok(false) => {}
        // Device loss is not a transient failure: keeping the dead D2D context
        // would fail every later frame and the overlay would stay silent for the
        // rest of the session. Dropping the renderer lets the next Present
        // rebuild it; the same frame is never retried.
        Err(error) if should_recreate(error.code().0) => {
            *guard = None;
            crate::log::write(&format!("D2D renderer dropped after device loss: {error}"));
        }
        Err(error) => log_draw_failure("draw", &format!("draw failed: {error}")),
    }
}

/// The DXGI device behind a swapchain, or None when the swapchain is not D3D11.
unsafe fn swapchain_dxgi_device(swapchain: *mut c_void) -> Option<IDXGIDevice> {
    let get_device: GetDeviceFn = std::mem::transmute(vtable_entry(swapchain, 7));
    let mut dxgi_ptr: *mut c_void = std::ptr::null_mut();
    let hr = get_device(swapchain, &IDXGIDevice::IID, &mut dxgi_ptr);
    if hr.is_err() || dxgi_ptr.is_null() {
        return None;
    }
    Some(IDXGIDevice::from_raw(dxgi_ptr))
}

/// One log line per failure kind; a broken swapchain would otherwise flood the
/// file every frame. The dedupe is per kind, so the first `rtv` failure cannot
/// hide a later, different `draw` failure.
fn log_draw_failure(kind: &'static str, message: &str) {
    static LOGGED: Mutex<Vec<&'static str>> = Mutex::new(Vec::new());
    if first_time(&LOGGED, kind) {
        crate::log::write(message);
    }
}

/// True the first time `kind` is seen. Separate from the log so the dedupe is
/// testable without touching a log file.
fn first_time(logged: &Mutex<Vec<&'static str>>, kind: &'static str) -> bool {
    let mut logged = match logged.lock() {
        Ok(guard) => guard,
        Err(poisoned) => poisoned.into_inner(),
    };
    if logged.iter().any(|seen| *seen == kind) {
        return false;
    }
    logged.push(kind);
    true
}

impl Renderer {
    pub(crate) unsafe fn new(
        dxgi: &IDXGIDevice,
        device: &ID3D11Device,
        context: &ID3D11DeviceContext,
    ) -> windows::core::Result<Self> {
        let d2d_device = D2D1CreateDevice(dxgi, None)?;
        let d2d = d2d_device.CreateDeviceContext(D2D1_DEVICE_CONTEXT_OPTIONS_NONE)?;
        let dwrite: IDWriteFactory = DWriteCreateFactory(DWRITE_FACTORY_TYPE_SHARED)?;
        let wic: IWICImagingFactory =
            CoCreateInstance(&CLSID_WICImagingFactory, None, CLSCTX_INPROC_SERVER)?;
        let text = ToastText::new(&dwrite)?;

        let vertex_shader = compile_vertex_shader(&device)?;
        let pixel_shader = compile_pixel_shader(&device)?;
        let sampler = create_sampler(&device)?;
        let blend = create_blend(&device)?;
        let raster = create_raster(&device)?;

        Ok(Self {
            d2d,
            dwrite,
            wic,
            text,
            icons: LruCache::new(ICON_CACHE_CAP),
            offsets: HashMap::new(),
            last_frame: None,
            device: device.clone(),
            context: context.clone(),
            overlay_texture: None,
            overlay_srv: None,
            overlay_target: None,
            overlay_size: (0, 0),
            vertex_shader,
            pixel_shader,
            sampler,
            blend,
            raster,
        })
    }

    unsafe fn ensure_overlay(&mut self, width: u32, height: u32) -> windows::core::Result<()> {
        if self.overlay_texture.is_some() && self.overlay_size == (width, height) {
            return Ok(());
        }
        self.overlay_target = None;
        self.overlay_srv = None;
        self.overlay_texture = None;

        let desc = D3D11_TEXTURE2D_DESC {
            Width: width,
            Height: height,
            MipLevels: 1,
            ArraySize: 1,
            Format: DXGI_FORMAT_B8G8R8A8_UNORM,
            SampleDesc: windows::Win32::Graphics::Dxgi::Common::DXGI_SAMPLE_DESC {
                Count: 1,
                Quality: 0,
            },
            Usage: D3D11_USAGE_DEFAULT,
            BindFlags: (D3D11_BIND_RENDER_TARGET.0 | D3D11_BIND_SHADER_RESOURCE.0) as u32,
            CPUAccessFlags: 0,
            MiscFlags: 0,
        };
        let mut texture: Option<ID3D11Texture2D> = None;
        self.device.CreateTexture2D(&desc, None, Some(&mut texture))?;
        let texture = texture.ok_or_else(windows::core::Error::from_win32)?;

        let mut srv: Option<ID3D11ShaderResourceView> = None;
        self.device
            .CreateShaderResourceView(&texture, None, Some(&mut srv))?;
        let srv = srv.ok_or_else(windows::core::Error::from_win32)?;

        let surface: IDXGISurface = texture.cast()?;
        let properties = D2D1_BITMAP_PROPERTIES1 {
            pixelFormat: D2D1_PIXEL_FORMAT {
                format: DXGI_FORMAT_B8G8R8A8_UNORM,
                alphaMode: D2D1_ALPHA_MODE_PREMULTIPLIED,
            },
            dpiX: 96.0,
            dpiY: 96.0,
            bitmapOptions: D2D1_BITMAP_OPTIONS_TARGET | D2D1_BITMAP_OPTIONS_CANNOT_DRAW,
            colorContext: std::mem::ManuallyDrop::new(None),
        };
        let target = self
            .d2d
            .CreateBitmapFromDxgiSurface(&surface, Some(&properties))?;

        self.overlay_texture = Some(texture);
        self.overlay_srv = Some(srv);
        self.overlay_target = Some(target);
        self.overlay_size = (width, height);
        Ok(())
    }

    /// Draws the active toasts into `target`. Returns false when there was
    /// nothing to draw, so the caller only records the renderer on a real frame.
    pub(crate) unsafe fn draw(
        &mut self,
        target: &ID3D11RenderTargetView,
        width: u32,
        height: u32,
    ) -> windows::core::Result<bool> {
        let toasts = state::active_toasts();
        if toasts.is_empty() {
            return Ok(false);
        }
        let now = Instant::now();
        let dt = frame_delta(self.last_frame, now);
        self.last_frame = Some(now);
        self.ensure_overlay(width, height)?;

        if let Some(target) = &self.overlay_target {
            self.d2d.SetTarget(target);
            self.d2d.BeginDraw();
            self.d2d.Clear(Some(&D2D1_COLOR_F {
                r: 0.0,
                g: 0.0,
                b: 0.0,
                a: 0.0,
            }));
            draw_toasts(
                &self.dwrite,
                &self.d2d,
                &mut self.text,
                &mut self.icons,
                &self.wic,
                &toasts,
                &mut self.offsets,
                width as f32,
                height as f32,
                dt,
            );
            self.d2d.EndDraw(None, None)?;
            self.d2d.SetTarget(None);
        }

        self.context
            .OMSetRenderTargets(Some(&[Some(target.clone())]), None);
        self.context.RSSetViewports(Some(&[D3D11_VIEWPORT {
            TopLeftX: 0.0,
            TopLeftY: 0.0,
            Width: width as f32,
            Height: height as f32,
            MinDepth: 0.0,
            MaxDepth: 1.0,
        }]));
        self.context
            .IASetPrimitiveTopology(D3D_PRIMITIVE_TOPOLOGY_TRIANGLELIST);
        self.context.IASetInputLayout(None);
        self.context.VSSetShader(&self.vertex_shader, None);
        self.context.PSSetShader(&self.pixel_shader, None);
        if let Some(srv) = &self.overlay_srv {
            self.context.PSSetShaderResources(0, Some(&[Some(srv.clone())]));
        }
        self.context.PSSetSamplers(0, Some(&[Some(self.sampler.clone())]));
        self.context.OMSetBlendState(&self.blend, None, 0xffffffff);
        self.context.RSSetState(&self.raster);
        self.context.Draw(3, 0);
        self.context.PSSetShaderResources(0, Some(&[None]));
        Ok(true)
    }
}

/// Compile one shader entry point for the D3D12 backend, which shares the same
/// HLSL as the D3D11 one.
pub(crate) unsafe fn compile(profile: &str, entry: &str) -> windows::core::Result<Vec<u8>> {
    compile_blob(profile, entry)
}

unsafe fn compile_blob(profile: &str, entry: &str) -> windows::core::Result<Vec<u8>> {
    let mut blob: Option<ID3DBlob> = None;
    let mut errors: Option<ID3DBlob> = None;
    let profile = format!("{profile}\0");
    let entry = format!("{entry}\0");
    D3DCompile(
        SHADER.as_ptr() as *const c_void,
        SHADER.len(),
        PCSTR::null(),
        None,
        None,
        PCSTR(entry.as_ptr()),
        PCSTR(profile.as_ptr()),
        0,
        0,
        &mut blob,
        Some(&mut errors),
    )
    .map_err(|error| {
        if let Some(errors) = &errors {
            let text = std::slice::from_raw_parts(
                errors.GetBufferPointer() as *const u8,
                errors.GetBufferSize(),
            );
            crate::log::write(&format!("shader error: {}", String::from_utf8_lossy(text)));
        }
        error
    })?;
    let blob = blob.ok_or_else(windows::core::Error::from_win32)?;
    let bytes = std::slice::from_raw_parts(blob.GetBufferPointer() as *const u8, blob.GetBufferSize());
    Ok(bytes.to_vec())
}

unsafe fn compile_vertex_shader(device: &ID3D11Device) -> windows::core::Result<ID3D11VertexShader> {
    let bytes = compile_blob("vs_5_0", "VS")?;
    let mut shader: Option<ID3D11VertexShader> = None;
    device.CreateVertexShader(&bytes, None, Some(&mut shader))?;
    shader.ok_or_else(windows::core::Error::from_win32)
}

unsafe fn compile_pixel_shader(device: &ID3D11Device) -> windows::core::Result<ID3D11PixelShader> {
    let bytes = compile_blob("ps_5_0", "PS")?;
    let mut shader: Option<ID3D11PixelShader> = None;
    device.CreatePixelShader(&bytes, None, Some(&mut shader))?;
    shader.ok_or_else(windows::core::Error::from_win32)
}

unsafe fn create_sampler(device: &ID3D11Device) -> windows::core::Result<ID3D11SamplerState> {
    let desc = D3D11_SAMPLER_DESC {
        Filter: D3D11_FILTER_MIN_MAG_MIP_LINEAR,
        AddressU: D3D11_TEXTURE_ADDRESS_CLAMP,
        AddressV: D3D11_TEXTURE_ADDRESS_CLAMP,
        AddressW: D3D11_TEXTURE_ADDRESS_CLAMP,
        ComparisonFunc: D3D11_COMPARISON_NEVER,
        ..Default::default()
    };
    let mut sampler: Option<ID3D11SamplerState> = None;
    device.CreateSamplerState(&desc, Some(&mut sampler))?;
    sampler.ok_or_else(windows::core::Error::from_win32)
}

unsafe fn create_blend(device: &ID3D11Device) -> windows::core::Result<ID3D11BlendState> {
    let mut desc = D3D11_BLEND_DESC::default();
    desc.RenderTarget[0] = D3D11_RENDER_TARGET_BLEND_DESC {
        BlendEnable: windows::core::BOOL(1),
        SrcBlend: D3D11_BLEND_ONE,
        DestBlend: D3D11_BLEND_INV_SRC_ALPHA,
        BlendOp: D3D11_BLEND_OP_ADD,
        SrcBlendAlpha: D3D11_BLEND_ONE,
        DestBlendAlpha: D3D11_BLEND_INV_SRC_ALPHA,
        BlendOpAlpha: D3D11_BLEND_OP_ADD,
        RenderTargetWriteMask: 0x0f,
    };
    let mut blend: Option<ID3D11BlendState> = None;
    device.CreateBlendState(&desc, Some(&mut blend))?;
    blend.ok_or_else(windows::core::Error::from_win32)
}

unsafe fn create_raster(device: &ID3D11Device) -> windows::core::Result<ID3D11RasterizerState> {
    let desc = D3D11_RASTERIZER_DESC {
        FillMode: D3D11_FILL_SOLID,
        CullMode: D3D11_CULL_NONE,
        DepthClipEnable: windows::core::BOOL(0),
        ..Default::default()
    };
    let mut raster: Option<ID3D11RasterizerState> = None;
    device.CreateRasterizerState(&desc, Some(&mut raster))?;
    raster.ok_or_else(windows::core::Error::from_win32)
}

pub(crate) unsafe fn make_format(
    dwrite: &IDWriteFactory,
    size: f32,
    weight: windows::Win32::Graphics::DirectWrite::DWRITE_FONT_WEIGHT,
) -> windows::core::Result<IDWriteTextFormat> {
    let format = dwrite.CreateTextFormat(
        w!("Segoe UI"),
        None,
        weight,
        DWRITE_FONT_STYLE_NORMAL,
        DWRITE_FONT_STRETCH_NORMAL,
        size,
        w!("en-us"),
    )?;
    let _ = format.SetTextAlignment(DWRITE_TEXT_ALIGNMENT_LEADING);
    let _ = format.SetParagraphAlignment(DWRITE_PARAGRAPH_ALIGNMENT_NEAR);
    Ok(format)
}

/// One of the three toast text formats.
#[derive(Clone, Copy, PartialEq, Eq)]
enum TextKind {
    Caption = 0,
    Title = 1,
    Small = 2,
}

/// The identity of one laid-out text block: the text, the format and the
/// layout box. The position is deliberately not part of it, so a toast that
/// reflows keeps its layouts.
#[derive(PartialEq)]
struct TextKey {
    text: String,
    kind: u8,
    width: u32,
    height: u32,
}

impl TextKey {
    fn matches(&self, text: &str, kind: TextKind, width: f32, height: f32) -> bool {
        self.kind == kind as u8
            && self.width == width.to_bits()
            && self.height == height.to_bits()
            && self.text == text
    }
}

/// The DirectWrite formats, the ellipsis trimming signs and the laid-out text
/// of the toasts on screen. A toast lives for seconds and its text does not
/// change, so a frame must not rebuild a layout or a UTF-16 buffer per block.
pub(crate) struct ToastText {
    formats: [IDWriteTextFormat; 3],
    signs: [Option<IDWriteInlineObject>; 3],
    layouts: LruCache<TextKey, IDWriteTextLayout>,
    scratch: Vec<u16>,
}

impl ToastText {
    pub(crate) unsafe fn new(dwrite: &IDWriteFactory) -> windows::core::Result<Self> {
        let caption = make_format(dwrite, 10.0, DWRITE_FONT_WEIGHT_SEMI_BOLD)?;
        let title = make_format(dwrite, 14.0, DWRITE_FONT_WEIGHT_SEMI_BOLD)?;
        let small = make_format(dwrite, 11.0, DWRITE_FONT_WEIGHT_NORMAL)?;
        let signs = [&caption, &title, &small]
            .map(|format| dwrite.CreateEllipsisTrimmingSign(format).ok());
        Ok(Self {
            formats: [caption, title, small],
            signs,
            layouts: LruCache::new(TEXT_CACHE_CAP),
            scratch: Vec::new(),
        })
    }

    unsafe fn layout(
        &mut self,
        dwrite: &IDWriteFactory,
        kind: TextKind,
        value: &str,
        width: f32,
        height: f32,
    ) -> Option<IDWriteTextLayout> {
        if let Some(layout) = self
            .layouts
            .find(|key| key.matches(value, kind, width, height))
        {
            return Some(layout);
        }
        self.scratch.clear();
        self.scratch.extend(value.encode_utf16());
        let layout = dwrite
            .CreateTextLayout(&self.scratch, &self.formats[kind as usize], width, height)
            .ok()?;
        let _ = layout.SetWordWrapping(DWRITE_WORD_WRAPPING_WRAP);
        let trimming = DWRITE_TRIMMING {
            granularity: DWRITE_TRIMMING_GRANULARITY_CHARACTER,
            delimiter: 0,
            delimiterCount: 0,
        };
        if let Some(sign) = &self.signs[kind as usize] {
            let _ = layout.SetTrimming(&trimming, Some(sign));
        }
        self.layouts.insert(
            TextKey {
                text: value.to_string(),
                kind: kind as u8,
                width: width.to_bits(),
                height: height.to_bits(),
            },
            layout.clone(),
        );
        Some(layout)
    }
}

/// The caption in the client language, allocation-free. The prefix test is the
/// same one the config always used: `russian`, `RU` and `ru-RU` all answer the
/// RU caption.
fn caption_for(language: &str) -> &'static str {
    let prefix = language.as_bytes().get(..2);
    if prefix.is_some_and(|prefix| prefix.eq_ignore_ascii_case(b"ru")) {
        "ДОСТИЖЕНИЕ ПОЛУЧЕНО"
    } else {
        "ACHIEVEMENT UNLOCKED"
    }
}

/// One frame of a toast's animation: a fade, a horizontal slide and the two
/// pop-in scales. All of it is pure, so the timing is testable without a
/// device.
#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) struct ToastMotion {
    pub alpha: f32,
    /// Horizontal offset in pixels; the card slides in from the right and
    /// drifts a little further right as it leaves.
    pub dx: f32,
    /// Card scale, about the card centre.
    pub scale: f32,
    /// Icon scale, about the icon centre and composed with the card scale.
    pub icon_scale: f32,
}

fn ease_out_cubic(t: f32) -> f32 {
    let t = t.clamp(0.0, 1.0);
    1.0 - (1.0 - t).powi(3)
}

/// Cubic ease-out with a small overshoot. The card and the icon use it so the
/// pop lands a touch past its resting size before it settles.
fn ease_out_back(t: f32) -> f32 {
    const C1: f32 = 1.70158;
    const C3: f32 = C1 + 1.0;
    let t = t.clamp(0.0, 1.0);
    1.0 + C3 * (t - 1.0).powi(3) + C1 * (t - 1.0).powi(2)
}

/// Where a toast is at age seconds into a total second life.
pub(crate) fn toast_motion(age: f32, total: f32) -> ToastMotion {
    let appear = (age / APPEAR_SECONDS).clamp(0.0, 1.0);
    let exit = ((total - age) / EXIT_SECONDS).clamp(0.0, 1.0);
    let slide_in = 1.0 - ease_out_cubic(appear);
    let slide_out = 1.0 - ease_out_cubic(exit);
    ToastMotion {
        alpha: ease_out_cubic(appear) * ease_out_cubic(exit),
        dx: slide_in * SLIDE_PX + slide_out * EXIT_SLIDE_PX,
        scale: SCALE_FROM + (1.0 - SCALE_FROM) * ease_out_back(appear),
        icon_scale: ICON_FROM + (1.0 - ICON_FROM) * ease_out_back(appear),
    }
}

/// Exponential smoothing factor for one frame: 1 - exp(-dt * 20).
fn reflow_step(dt: f32) -> f32 {
    1.0 - (-dt.clamp(0.0, MAX_FRAME_SECONDS) * REFLOW_RATE).exp()
}

/// Ease a stack offset toward its slot. The factor never exceeds one, so the
/// stack can approach its slot but never overshoot it.
fn reflow(current: f32, target: f32, dt: f32) -> f32 {
    current + (target - current) * reflow_step(dt)
}

/// Seconds since the previous frame, clamped so a long hitch cannot jump the
/// stack. The first frame starts at zero: nothing moves before there is a
/// previous frame to measure against.
pub(crate) fn frame_delta(last: Option<Instant>, now: Instant) -> f32 {
    match last {
        Some(last) => now
            .saturating_duration_since(last)
            .as_secs_f32()
            .clamp(0.0, MAX_FRAME_SECONDS),
        None => 0.0,
    }
}

/// Rotation of the rays in radians at age seconds. It only ever grows, so the
/// halo keeps turning for as long as the toast lives.
fn ray_turn(age: f32) -> f32 {
    age.max(0.0) * RAY_TURN_PER_SECOND.to_radians()
}

/// Rotation of the ring in radians at age seconds; it turns the other way.
fn ring_turn(age: f32) -> f32 {
    age.max(0.0) * RING_TURN_PER_SECOND.to_radians()
}

/// Alpha of the rare halo: it blooms over RAY_FADE_SECONDS and then holds for
/// the rest of the toast. The card alpha fades it out on the way out.
fn ray_envelope(age: f32) -> f32 {
    if !(age > 0.0) {
        return 0.0;
    }
    RAY_ALPHA * ease_out_cubic((age / RAY_FADE_SECONDS).min(1.0))
}

/// Soft breath of the ring: RING_ALPHA_BASE +/- RING_ALPHA_SWING with a
/// RING_PULSE_SECONDS period. It never reaches zero and never outshines the
/// rays.
fn ring_alpha(age: f32) -> f32 {
    let phase = std::f32::consts::TAU * age.max(0.0) / RING_PULSE_SECONDS;
    RING_ALPHA_BASE + RING_ALPHA_SWING * phase.sin()
}

/// The ten ray segments of one halo frame, already clipped to the card. The
/// rays grow in over RAY_FADE_SECONDS and turn for the whole toast.
fn ray_segments(centre: Vector2, card: D2D_RECT_F, age: f32) -> Vec<(Vector2, Vector2)> {
    let age = age.max(0.0);
    let grow = ease_out_cubic((age / RAY_FADE_SECONDS).min(1.0));
    let length = RAY_LENGTH_FROM + (RAY_LENGTH_TO - RAY_LENGTH_FROM) * grow;
    let turn = ray_turn(age);
    let mut segments = Vec::with_capacity(RAY_COUNT);
    for index in 0..RAY_COUNT {
        let angle = turn + index as f32 * std::f32::consts::TAU / RAY_COUNT as f32;
        let (sin, cos) = (angle.sin(), angle.cos());
        let start = Vector2 {
            X: centre.X + cos * RAY_INNER,
            Y: centre.Y + sin * RAY_INNER,
        };
        let end = Vector2 {
            X: centre.X + cos * (RAY_INNER + length),
            Y: centre.Y + sin * (RAY_INNER + length),
        };
        // The icon sits close to the card edge, so a full-length ray would
        // leave the card. Clip it here as well as by the D2D clip, so the
        // geometry stays inside the card by construction.
        if let Some(segment) = clip_segment(start, end, card) {
            segments.push(segment);
        }
    }
    segments
}

/// Clip a segment to an axis-aligned rectangle (Liang-Barsky). None when the
/// segment does not touch the rectangle at all.
fn clip_segment(start: Vector2, end: Vector2, rect: D2D_RECT_F) -> Option<(Vector2, Vector2)> {
    let dx = end.X - start.X;
    let dy = end.Y - start.Y;
    let mut t0 = 0.0f32;
    let mut t1 = 1.0f32;
    for (p, q) in [
        (-dx, start.X - rect.left),
        (dx, rect.right - start.X),
        (-dy, start.Y - rect.top),
        (dy, rect.bottom - start.Y),
    ] {
        if p == 0.0 {
            if q < 0.0 {
                return None;
            }
        } else {
            let r = q / p;
            if p < 0.0 {
                if r > t1 {
                    return None;
                }
                t0 = t0.max(r);
            } else {
                if r < t0 {
                    return None;
                }
                t1 = t1.min(r);
            }
        }
    }
    Some((
        Vector2 {
            X: start.X + dx * t0,
            Y: start.Y + dy * t0,
        },
        Vector2 {
            X: start.X + dx * t1,
            Y: start.Y + dy * t1,
        },
    ))
}
/// The ring, drawn as short dashes: a closed circle would make its turn
/// invisible, and the gaps are what the eye tracks. Each dash is a chord, so
/// they stay short enough that the chord cannot be told from an arc.
fn ring_dashes(centre: Vector2, radius: f32, turn: f32) -> Vec<(Vector2, Vector2)> {
    let slot = std::f32::consts::TAU / RING_DASHES as f32;
    let mut dashes = Vec::with_capacity(RING_DASHES);
    for index in 0..RING_DASHES {
        let start = turn + index as f32 * slot;
        let end = start + slot * RING_DASH_FILL;
        dashes.push((
            Vector2 {
                X: centre.X + start.cos() * radius,
                Y: centre.Y + start.sin() * radius,
            },
            Vector2 {
                X: centre.X + end.cos() * radius,
                Y: centre.Y + end.sin() * radius,
            },
        ));
    }
    dashes
}

#[allow(clippy::too_many_arguments)]
pub(crate) unsafe fn draw_toasts(
    dwrite: &IDWriteFactory,
    context: &ID2D1RenderTarget,
    text_cache: &mut ToastText,
    icons: &mut LruCache<PathBuf, ID2D1Bitmap>,
    wic: &IWICImagingFactory,
    toasts: &[Toast],
    offsets: &mut HashMap<Instant, f32>,
    width: f32,
    height: f32,
    dt: f32,
) {
    // Newest first: index 0 is the toast that just appeared, and every older
    // one sits one slot lower.
    let stacked: Vec<&Toast> = toasts.iter().rev().collect();

    // A toast that left the screen must not leave its offset behind, or the
    // next unlock would start from the old position.
    let active: Vec<Instant> = stacked.iter().map(|toast| toast.created).collect();
    offsets.retain(|created, _| active.contains(created));

    // Reflow before drawing, so a toast that is still easing toward its slot
    // is drawn where it is now, not where it will end up.
    for (index, toast) in stacked.iter().enumerate() {
        let target = MARGIN + index as f32 * (TOAST_H + GAP);
        let offset = offsets.entry(toast.created).or_insert(target);
        *offset = reflow(*offset, target, dt);
    }

    // One brush per frame, recoloured before each draw: the palette has about
    // a dozen colours and a brush per colour per toast was the old cost.
    let Ok(brush) = solid(context, CAPTION) else { return };
    // The caption is the same for every toast this frame; read it once.
    let caption = state::with_language(caption_for);

    let now = Instant::now();
    for toast in &stacked {
        let age = now.duration_since(toast.created).as_secs_f32();
        let total = toast.duration.as_secs_f32();
        let motion = toast_motion(age, total);
        if motion.alpha <= 0.0 {
            continue;
        }
        let alpha = motion.alpha;
        let bottom = offsets.get(&toast.created).copied().unwrap_or(MARGIN);
        let left = width - MARGIN - TOAST_W + motion.dx;
        let top = height - bottom - TOAST_H;
        let rect = D2D_RECT_F {
            left,
            top,
            right: left + TOAST_W,
            bottom: top + TOAST_H,
        };
        let centre = Vector2 {
            X: left + TOAST_W * 0.5,
            Y: top + TOAST_H * 0.5,
        };

        // The whole card moves as one piece: the shadow, the plate, the halo
        // and the icon share one scale about the card centre and one slide.
        context.SetTransform(&card_transform(centre, motion.scale, motion.dx));

        // A soft drop shadow instead of a hard offset plate: four stacked
        // rounded rects, each wider, lower and fainter than the one before.
        for (spread, dy, tone) in SHADOW_LAYERS {
            let layer = rounded(
                D2D_RECT_F {
                    left: rect.left - spread,
                    top: rect.top - spread + dy,
                    right: rect.right + spread,
                    bottom: rect.bottom + spread + dy,
                },
                6.0 + spread * 0.5,
            );
            fill(context, &brush, &layer, fade(rgba(0.0, 0.0, 0.0, tone), alpha));
        }

        let card = rounded(rect, 6.0);
        fill(context, &brush, &card, fade(CARD_FILL, alpha));
        stroke(context, &brush, &card, fade(CARD_BORDER, alpha), 1.0);

        // Long names and descriptions must never escape the card: the text
        // layouts trim with an ellipsis and the clip is the last safety net.
        context.PushAxisAlignedClip(&rect, D2D1_ANTIALIAS_MODE_PER_PRIMITIVE);

        let icon_rect = D2D_RECT_F {
            left: left + 12.0,
            top: top + 30.0,
            right: left + 12.0 + ICON,
            bottom: top + 30.0 + ICON,
        };
        let icon_centre = Vector2 {
            X: left + 12.0 + ICON * 0.5,
            Y: top + 30.0 + ICON * 0.5,
        };

        // The rare halo goes behind the icon bitmap and stays inside the card
        // clip that is already pushed.
        if toast.rare {
            draw_rays(context, &brush, icon_centre, rect, age, alpha);
        }

        // The icon pops in harder than the card, so it gets its own scale
        // about its own centre, composed with the card transform.
        context.SetTransform(&icon_transform(
            centre,
            icon_centre,
            motion.scale,
            motion.icon_scale,
            motion.dx,
        ));
        let mut drew_icon = false;
        if let Some(path) = &toast.icon {
            if let Ok(bitmap) = icon_bitmap(context, wic, icons, path) {
                context.DrawBitmap(
                    &bitmap,
                    Some(&icon_rect),
                    alpha,
                    D2D1_BITMAP_INTERPOLATION_MODE_LINEAR,
                    None,
                );
                drew_icon = true;
            }
        }
        if !drew_icon {
            fill(context, &brush, &rounded(icon_rect, 4.0), rgba(0.24, 0.24, 0.24, alpha));
        }
        context.SetTransform(&card_transform(centre, motion.scale, motion.dx));

        let text_left = left + 12.0 + ICON + 12.0;
        let text_width = TOAST_W - (ICON + 36.0);

        if !toast.game.is_empty() {
            text(
                dwrite,
                context,
                text_cache,
                TextKind::Caption,
                caption,
                D2D_RECT_F {
                    left: text_left,
                    top: top + 12.0,
                    right: text_left + text_width,
                    bottom: top + 26.0,
                },
                fade(CAPTION, alpha),
                &brush,
            );
        }

        text(
            dwrite,
            context,
            text_cache,
            TextKind::Title,
            &toast.title,
            D2D_RECT_F {
                left: text_left,
                top: top + 28.0,
                right: text_left + text_width,
                bottom: top + 47.0,
            },
            rgba(1.0, 1.0, 1.0, alpha),
            &brush,
        );

        if !toast.description.is_empty() {
            text(
                dwrite,
                context,
                text_cache,
                TextKind::Small,
                &toast.description,
                D2D_RECT_F {
                    left: text_left,
                    top: top + 49.0,
                    right: text_left + text_width,
                    bottom: top + 79.0,
                },
                fade(DESCRIPTION, alpha),
                &brush,
            );
        }

        if !toast.game.is_empty() {
            text(
                dwrite,
                context,
                text_cache,
                TextKind::Small,
                &toast.game,
                D2D_RECT_F {
                    left: text_left,
                    top: top + 82.0,
                    right: text_left + text_width,
                    bottom: top + 98.0,
                },
                fade(FOOTER, alpha),
                &brush,
            );
        }

        context.PopAxisAlignedClip();
        // The next toast sets its own transform; this keeps the render target
        // clean if anything else is drawn after the stack.
        context.SetTransform(&IDENTITY);
    }
}

/// Scale about a point plus a horizontal slide, as a Direct2D matrix.
fn card_transform(centre: Vector2, scale: f32, dx: f32) -> Matrix3x2 {
    Matrix3x2 {
        M11: scale,
        M12: 0.0,
        M21: 0.0,
        M22: scale,
        M31: centre.X * (1.0 - scale) + dx,
        M32: centre.Y * (1.0 - scale),
    }
}

/// The card transform with the icon's own pop-in scale composed in, about the
/// icon centre, so the icon grows in place instead of drifting.
fn icon_transform(
    centre: Vector2,
    icon_centre: Vector2,
    scale: f32,
    icon_scale: f32,
    dx: f32,
) -> Matrix3x2 {
    let combined = scale * icon_scale;
    Matrix3x2 {
        M11: combined,
        M12: 0.0,
        M21: 0.0,
        M22: combined,
        M31: centre.X * (1.0 - scale) + dx + icon_centre.X * scale * (1.0 - icon_scale),
        M32: centre.Y * (1.0 - scale) + icon_centre.Y * scale * (1.0 - icon_scale),
    }
}

/// The rare treatment: ten thin gold rays, a soft inner ring and a dashed ring
/// that turns the other way and breathes, all behind the icon. Everything is
/// drawn inside the card clip and lives as long as the toast does.
unsafe fn draw_rays(
    context: &ID2D1RenderTarget,
    brush: &ID2D1SolidColorBrush,
    centre: Vector2,
    card: D2D_RECT_F,
    age: f32,
    alpha: f32,
) {
    let envelope = ray_envelope(age);
    if envelope <= 0.0 || alpha <= 0.0 {
        return;
    }
    brush.SetColor(&fade(GOLD_RAY, envelope * alpha));
    for (start, end) in ray_segments(centre, card, age) {
        context.DrawLine(start, end, brush, RAY_WIDTH, None::<&ID2D1StrokeStyle>);
    }
    // The soft ring keeps the halo grounded while the rays turn.
    let soft = D2D1_ELLIPSE {
        point: centre,
        radiusX: SOFT_RING_RADIUS,
        radiusY: SOFT_RING_RADIUS,
    };
    brush.SetColor(&fade(GOLD_RAY, envelope * alpha * SOFT_RING_TONE));
    context.DrawEllipse(&soft, brush, RING_WIDTH, None::<&ID2D1StrokeStyle>);
    // The dashed ring counter-rotates and pulses; the icon goes on top.
    brush.SetColor(&fade(GOLD_RAY, ring_alpha(age) * alpha));
    for (start, end) in ring_dashes(centre, RING_RADIUS, ring_turn(age)) {
        context.DrawLine(start, end, brush, RING_WIDTH, None::<&ID2D1StrokeStyle>);
    }
}

#[allow(clippy::too_many_arguments)]
unsafe fn text(
    dwrite: &IDWriteFactory,
    context: &ID2D1RenderTarget,
    cache: &mut ToastText,
    kind: TextKind,
    value: &str,
    rect: D2D_RECT_F,
    color: D2D1_COLOR_F,
    brush: &ID2D1SolidColorBrush,
) {
    if value.is_empty() {
        return;
    }
    let width = (rect.right - rect.left).max(1.0);
    let height = (rect.bottom - rect.top).max(1.0);
    let Some(layout) = cache.layout(dwrite, kind, value, width, height) else {
        return;
    };
    brush.SetColor(&color);
    context.DrawTextLayout(
        Vector2 {
            X: rect.left,
            Y: rect.top,
        },
        &layout,
        brush,
        D2D1_DRAW_TEXT_OPTIONS_NONE,
    );
}

unsafe fn fill(
    context: &ID2D1RenderTarget,
    brush: &ID2D1SolidColorBrush,
    rect: &D2D1_ROUNDED_RECT,
    color: D2D1_COLOR_F,
) {
    brush.SetColor(&color);
    context.FillRoundedRectangle(rect, brush);
}

unsafe fn stroke(
    context: &ID2D1RenderTarget,
    brush: &ID2D1SolidColorBrush,
    rect: &D2D1_ROUNDED_RECT,
    color: D2D1_COLOR_F,
    width: f32,
) {
    brush.SetColor(&color);
    context.DrawRoundedRectangle(rect, brush, width, None);
}

unsafe fn solid(context: &ID2D1RenderTarget, color: D2D1_COLOR_F) -> windows::core::Result<ID2D1SolidColorBrush> {
    context.CreateSolidColorBrush(&color, None)
}

fn rounded(rect: D2D_RECT_F, radius: f32) -> D2D1_ROUNDED_RECT {
    D2D1_ROUNDED_RECT {
        rect,
        radiusX: radius,
        radiusY: radius,
    }
}

/// Palette colours have to be usable in const context, hence `const fn`.
const fn rgba(r: f32, g: f32, b: f32, a: f32) -> D2D1_COLOR_F {
    D2D1_COLOR_F { r, g, b, a }
}

/// Apply the toast's own fade-in/fade-out alpha to a palette colour.
fn fade(color: D2D1_COLOR_F, alpha: f32) -> D2D1_COLOR_F {
    D2D1_COLOR_F {
        r: color.r,
        g: color.g,
        b: color.b,
        a: color.a * alpha,
    }
}

unsafe fn icon_bitmap(
    context: &ID2D1RenderTarget,
    wic: &IWICImagingFactory,
    cache: &mut LruCache<PathBuf, ID2D1Bitmap>,
    path: &Path,
) -> windows::core::Result<ID2D1Bitmap> {
    if let Some(bitmap) = cache.find(|key| key.as_path() == path) {
        return Ok(bitmap);
    }
    let wide: Vec<u16> = path
        .as_os_str()
        .to_string_lossy()
        .encode_utf16()
        .chain(std::iter::once(0))
        .collect();
    let decoder = wic.CreateDecoderFromFilename(
        PCWSTR(wide.as_ptr()),
        None,
        windows::Win32::Foundation::GENERIC_READ,
        WICDecodeMetadataCacheOnLoad,
    )?;
    let frame = decoder.GetFrame(0)?;
    let converter = wic.CreateFormatConverter()?;
    converter.Initialize(
        &frame,
        &GUID_WICPixelFormat32bppPBGRA,
        WICBitmapDitherTypeNone,
        None,
        0.0,
        WICBitmapPaletteTypeCustom,
    )?;
    let bitmap = context.CreateBitmapFromWicBitmap(&converter, None)?;
    cache.insert(path.to_path_buf(), bitmap.clone());
    Ok(bitmap)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Duration;

    /// The palette is neutral black: every channel is identical, so the toast
    /// cannot pick up a tint of any hue.
    fn assert_neutral(name: &str, color: D2D1_COLOR_F) {
        assert_eq!(color.r, color.g, "{name} must not lean red or green");
        assert_eq!(color.g, color.b, "{name} must not carry a blue cast: {color:?}");
    }

    #[test]
    fn palette_channels_are_neutral() {
        assert_neutral("CARD_FILL", CARD_FILL);
        assert_neutral("CARD_BORDER", CARD_BORDER);
        assert_neutral("CAPTION", CAPTION);
        assert_neutral("DESCRIPTION", DESCRIPTION);
        assert_neutral("FOOTER", FOOTER);
        assert!(CARD_FILL.a > 0.9, "the card must stay nearly opaque");
    }

    #[test]
    fn shadow_ladder_is_monotonic_and_inside_the_margin() {
        assert_eq!(SHADOW_LAYERS.len(), 4, "the ladder is four layers");
        for pair in SHADOW_LAYERS.windows(2) {
            let (inner, outer) = (pair[0], pair[1]);
            assert!(
                outer.0 > inner.0,
                "spread must strictly grow: {} -> {}",
                inner.0,
                outer.0
            );
            assert!(
                outer.2 < inner.2,
                "alpha must strictly fall: {} -> {}",
                inner.2,
                outer.2
            );
        }
        let widest = SHADOW_LAYERS[SHADOW_LAYERS.len() - 1].0;
        assert!(
            widest < MARGIN - 4.0,
            "the widest shadow ({widest}) must stay inside the margin ({MARGIN})"
        );
    }

    /// The same 340 x 108 card the renderer draws, with the icon where it
    /// always sits: 12 px from the left edge and 30 px from the top.
    fn card_box() -> D2D_RECT_F {
        D2D_RECT_F {
            left: 100.0,
            top: 40.0,
            right: 440.0,
            bottom: 148.0,
        }
    }

    fn icon_centre_of(card: D2D_RECT_F) -> Vector2 {
        Vector2 {
            X: card.left + 12.0 + ICON * 0.5,
            Y: card.top + 30.0 + ICON * 0.5,
        }
    }

    #[test]
    fn gold_ray_is_warm() {
        assert!(
            GOLD_RAY.r > GOLD_RAY.g && GOLD_RAY.g > GOLD_RAY.b,
            "the rare halo must stay gold: {GOLD_RAY:?}"
        );
        assert!(GOLD_RAY.a > 0.0);
    }
    #[test]
    fn appear_alpha_rises_monotonically() {
        let total = 4.0;
        let mut previous = 0.0;
        for step in 0..=100 {
            let age = APPEAR_SECONDS * step as f32 / 100.0;
            let alpha = toast_motion(age, total).alpha;
            assert!(alpha >= previous, "alpha fell at {age}s: {previous} -> {alpha}");
            previous = alpha;
        }
        assert!(
            (previous - 1.0).abs() < 1e-4,
            "the card must be fully opaque when it appears, got {previous}"
        );
    }

    #[test]
    fn appear_settles_and_the_overshoot_stays_small() {
        let total = 4.0;
        let settled = toast_motion(APPEAR_SECONDS, total);
        assert!(settled.dx.abs() < 1e-4, "the slide must end at zero, got {}", settled.dx);
        assert!((settled.scale - 1.0).abs() < 1e-4, "card scale must settle, got {}", settled.scale);
        assert!(
            (settled.icon_scale - 1.0).abs() < 1e-4,
            "icon scale must settle, got {}",
            settled.icon_scale
        );
        let mut peak_card = 0.0f32;
        let mut peak_icon = 0.0f32;
        for step in 0..=200 {
            let age = APPEAR_SECONDS * step as f32 / 200.0;
            let motion = toast_motion(age, total);
            assert!(motion.scale >= SCALE_FROM - 1e-4, "the card may not shrink below SCALE_FROM");
            assert!(motion.icon_scale >= ICON_FROM - 1e-4, "the icon may not shrink below ICON_FROM");
            peak_card = peak_card.max(motion.scale);
            peak_icon = peak_icon.max(motion.icon_scale);
        }
        assert!(peak_card > 1.0, "the card must actually overshoot");
        assert!(peak_card <= 1.008, "card overshoot must stay under 1.008, got {peak_card}");
        assert!(peak_icon <= 1.04, "icon overshoot must stay under 1.04, got {peak_icon}");
    }
    #[test]
    fn exit_fades_out_and_drifts_right() {
        let total = 4.0;
        let ended = toast_motion(total, total);
        assert_eq!(ended.alpha, 0.0, "the exit must fade to nothing");
        assert!(
            (ended.dx - EXIT_SLIDE_PX).abs() < 1e-4,
            "the exit drifts {} px, got {}",
            EXIT_SLIDE_PX,
            ended.dx
        );
        let half = toast_motion(total - EXIT_SECONDS * 0.5, total);
        assert!(
            half.alpha > 0.2 && half.alpha < 1.0,
            "halfway through the exit the card is still visible, got {}",
            half.alpha
        );
        let after = toast_motion(total + 1.0, total);
        assert_eq!(after.alpha, 0.0);
    }

    #[test]
    fn reflow_step_matches_exponential_smoothing() {
        assert_eq!(reflow_step(0.0), 0.0);
        let step = reflow_step(0.05);
        let expected = 1.0 - (-0.05f32 * REFLOW_RATE).exp();
        assert!((step - expected).abs() < 1e-6, "step {step} != {expected}");
        assert!(
            (reflow_step(1.0) - reflow_step(MAX_FRAME_SECONDS)).abs() < 1e-6,
            "a hitch longer than MAX_FRAME_SECONDS must be clamped"
        );
        assert!(reflow_step(1.0) < 1.0, "one frame must never reach the target outright");
    }

    #[test]
    fn reflow_eases_toward_the_target_without_overshooting() {
        let target = MARGIN + 2.0 * (TOAST_H + GAP);
        let mut offset = MARGIN;
        for _ in 0..120 {
            let next = reflow(offset, target, 1.0 / 60.0);
            assert!(next >= offset, "the stack must not move up");
            assert!(next <= target, "the stack must not overshoot its slot");
            offset = next;
        }
        assert!(
            (offset - target).abs() < 0.5,
            "the stack settles on its slot, got {offset} for {target}"
        );
        let jump = reflow(MARGIN, target, 1.0);
        assert!(jump > target * 0.8 && jump <= target, "a clamped hitch jumps too far: {jump}");
    }

    #[test]
    fn frame_delta_is_clamped_and_starts_at_zero() {
        let now = Instant::now();
        assert_eq!(frame_delta(None, now), 0.0);
        assert_eq!(
            frame_delta(Some(now - Duration::from_secs(5)), now),
            MAX_FRAME_SECONDS
        );
        let short = frame_delta(Some(now - Duration::from_millis(10)), now);
        assert!((short - 0.01).abs() < 1e-3, "a normal frame is about 10 ms, got {short}");
    }
    #[test]
    fn ray_envelope_blooms_then_holds() {
        assert_eq!(ray_envelope(0.0), 0.0);
        assert_eq!(ray_envelope(-1.0), 0.0);
        let bloomed = ray_envelope(RAY_FADE_SECONDS);
        assert!(
            (bloomed - RAY_ALPHA).abs() < 1e-5,
            "the halo holds {RAY_ALPHA} once it has bloomed, got {bloomed}"
        );
        let mut previous = 0.0;
        for step in 0..=20 {
            let age = RAY_FADE_SECONDS * step as f32 / 20.0;
            let value = ray_envelope(age);
            assert!(value >= previous - 1e-6, "the halo must bloom, not flicker");
            assert!(value <= RAY_ALPHA + 1e-6);
            previous = value;
        }
        // It stays on for the rest of the toast instead of fading out early.
        for age in [0.7f32, 1.0, 2.5, 4.0, 5.9] {
            let value = ray_envelope(age);
            assert!(
                (value - RAY_ALPHA).abs() < 1e-5,
                "the halo must stay on at {age}s, got {value}"
            );
            assert!(value > 0.0);
        }
    }

    #[test]
    fn ray_halo_is_ten_segments_inside_the_card() {
        let card = card_box();
        let centre = icon_centre_of(card);
        for step in 0..=24 {
            let age = 6.0 * step as f32 / 24.0;
            let segments = ray_segments(centre, card, age);
            assert_eq!(segments.len(), RAY_COUNT, "the halo is {RAY_COUNT} rays");
            for (start, end) in segments {
                for point in [start, end] {
                    assert!(
                        point.X >= card.left - 0.01 && point.X <= card.right + 0.01,
                        "a ray escapes the card horizontally at {point:?}"
                    );
                    assert!(
                        point.Y >= card.top - 0.01 && point.Y <= card.bottom + 0.01,
                        "a ray escapes the card vertically at {point:?}"
                    );
                }
                let start_radius =
                    ((start.X - centre.X).powi(2) + (start.Y - centre.Y).powi(2)).sqrt();
                assert!(
                    (start_radius - RAY_INNER).abs() < 1e-3,
                    "a ray must start at RAY_INNER, got {start_radius}"
                );
                let length = ((end.X - start.X).powi(2) + (end.Y - start.Y).powi(2)).sqrt();
                assert!(length > 0.0, "a ray must have length");
            }
        }
    }
    #[test]
    fn ray_rotation_grows_monotonically() {
        assert_eq!(ray_turn(0.0), 0.0);
        assert_eq!(ray_turn(-1.0), 0.0);
        let mut previous = ray_turn(0.0);
        for step in 1..=60 {
            let age = 6.0 * step as f32 / 60.0;
            let turn = ray_turn(age);
            assert!(turn > previous, "the rays must keep turning: {previous} -> {turn}");
            previous = turn;
        }
        assert!(
            (ray_turn(1.0) - 20.0f32.to_radians()).abs() < 1e-4,
            "the rays turn about 20 degrees per second, got {}",
            ray_turn(1.0)
        );
        let seconds_per_turn = std::f32::consts::TAU / RAY_TURN_PER_SECOND.to_radians();
        assert!(
            (seconds_per_turn - 18.0).abs() < 0.01,
            "a full ray turn takes about 18 s, got {seconds_per_turn}"
        );
    }

    #[test]
    fn ring_counter_rotates() {
        assert_eq!(ring_turn(0.0), 0.0);
        let mut previous = ring_turn(0.0);
        for step in 1..=60 {
            let age = 6.0 * step as f32 / 60.0;
            let turn = ring_turn(age);
            assert!(turn < previous, "the ring must turn the other way: {previous} -> {turn}");
            previous = turn;
        }
        assert!(
            (ring_turn(1.0) + 15.0f32.to_radians()).abs() < 1e-4,
            "the ring turns about 15 degrees per second, got {}",
            ring_turn(1.0)
        );
        let seconds_per_turn = std::f32::consts::TAU / RING_TURN_PER_SECOND.abs().to_radians();
        assert!(
            (seconds_per_turn - 24.0).abs() < 0.01,
            "a full ring turn takes about 24 s, got {seconds_per_turn}"
        );
        for age in [0.5f32, 1.0, 3.0, 5.5] {
            assert!(ray_turn(age) > 0.0, "the rays turn one way");
            assert!(ring_turn(age) < 0.0, "the ring turns the other way");
        }
    }

    #[test]
    fn ring_pulse_stays_within_bounds() {
        let low = RING_ALPHA_BASE - RING_ALPHA_SWING;
        let high = RING_ALPHA_BASE + RING_ALPHA_SWING;
        let mut seen_low = f32::INFINITY;
        let mut seen_high = f32::NEG_INFINITY;
        for step in 0..=1800 {
            let age = 6.0 * step as f32 / 1800.0;
            let value = ring_alpha(age);
            assert!(
                value >= low - 1e-5 && value <= high + 1e-5,
                "ring alpha {value} left its bounds at {age}s"
            );
            assert!(value > 0.0, "the ring must never disappear");
            seen_low = seen_low.min(value);
            seen_high = seen_high.max(value);
        }
        assert!(seen_low < low + 0.01, "the ring must actually dim, got {seen_low}");
        assert!(
            seen_high > high - 0.01,
            "the ring must actually brighten, got {seen_high}"
        );
        // One breath per RING_PULSE_SECONDS.
        assert!(
            (ring_alpha(0.5) - ring_alpha(0.5 + RING_PULSE_SECONDS)).abs() < 1e-3,
            "the pulse repeats every {RING_PULSE_SECONDS} s"
        );
    }

    #[test]
    fn ring_dashes_stay_inside_the_card() {
        let card = card_box();
        let centre = icon_centre_of(card);
        for step in 0..=24 {
            let age = 6.0 * step as f32 / 24.0;
            let dashes = ring_dashes(centre, RING_RADIUS, ring_turn(age));
            assert_eq!(dashes.len(), RING_DASHES, "the ring is {RING_DASHES} dashes");
            for (start, end) in dashes {
                for point in [start, end] {
                    assert!(
                        point.X >= card.left - 0.01 && point.X <= card.right + 0.01,
                        "a ring dash escapes the card horizontally at {point:?}"
                    );
                    assert!(
                        point.Y >= card.top - 0.01 && point.Y <= card.bottom + 0.01,
                        "a ring dash escapes the card vertically at {point:?}"
                    );
                }
                let radius =
                    ((start.X - centre.X).powi(2) + (start.Y - centre.Y).powi(2)).sqrt();
                assert!(
                    (radius - RING_RADIUS).abs() < 1e-3,
                    "a ring dash sits at RING_RADIUS, got {radius}"
                );
            }
        }
    }

    #[test]
    fn clip_segment_keeps_only_the_visible_part() {
        let card = card_box();
        let outside = clip_segment(
            Vector2 { X: 0.0, Y: 0.0 },
            Vector2 { X: 50.0, Y: 20.0 },
            card,
        );
        assert!(outside.is_none(), "a segment away from the card has nothing to draw");
        let (start, end) = clip_segment(
            Vector2 { X: 90.0, Y: 94.0 },
            Vector2 { X: 130.0, Y: 94.0 },
            card,
        )
        .expect("the segment crosses the left edge");
        assert!((start.X - card.left).abs() < 1e-4, "clipped start {start:?}");
        assert!((end.X - 130.0).abs() < 1e-4, "clipped end {end:?}");
    }

    #[test]
    fn card_transform_scales_about_the_centre() {
        let centre = Vector2 { X: 270.0, Y: 94.0 };
        let matrix = card_transform(centre, 0.96, 12.0);
        let x = centre.X * matrix.M11 + centre.Y * matrix.M21 + matrix.M31;
        let y = centre.X * matrix.M12 + centre.Y * matrix.M22 + matrix.M32;
        assert!((x - (centre.X + 12.0)).abs() < 1e-3, "the centre only slides: {x}");
        assert!((y - centre.Y).abs() < 1e-3, "the centre keeps its height: {y}");
    }

    #[test]
    fn icon_transform_anchors_the_icon_centre() {
        let centre = Vector2 { X: 270.0, Y: 94.0 };
        let icon = Vector2 { X: 136.0, Y: 94.0 };
        let card = card_transform(centre, 0.96, 12.0);
        let matrix = icon_transform(centre, icon, 0.96, 0.86, 12.0);
        let x = icon.X * matrix.M11 + icon.Y * matrix.M21 + matrix.M31;
        let y = icon.X * matrix.M12 + icon.Y * matrix.M22 + matrix.M32;
        let expected_x = icon.X * card.M11 + icon.Y * card.M21 + card.M31;
        let expected_y = icon.X * card.M12 + icon.Y * card.M22 + card.M32;
        assert!(
            (x - expected_x).abs() < 1e-3,
            "the icon centre follows the card: {x} vs {expected_x}"
        );
        assert!(
            (y - expected_y).abs() < 1e-3,
            "the icon centre follows the card: {y} vs {expected_y}"
        );
    }

    #[test]
    fn device_loss_asks_for_a_new_renderer() {
        use windows::Win32::Foundation::{D2DERR_WRONG_STATE, E_FAIL, S_OK};

        assert!(
            should_recreate(D2DERR_RECREATE_TARGET.0),
            "EndDraw after a device reset answers D2DERR_RECREATE_TARGET"
        );
        assert!(
            should_recreate(DXGI_ERROR_DEVICE_REMOVED.0),
            "a removed device is device loss"
        );
        assert!(
            should_recreate(DXGI_ERROR_DEVICE_RESET.0),
            "a reset device is device loss"
        );
        assert!(!should_recreate(S_OK.0));
        assert!(
            !should_recreate(E_FAIL.0),
            "a generic failure must not rebuild the renderer"
        );
        assert!(
            !should_recreate(D2DERR_WRONG_STATE.0),
            "a D2D misuse error is not device loss"
        );
    }

    #[test]
    fn a_replaced_device_asks_for_a_new_renderer() {
        assert!(
            device_matches(0x1000, 0x1000),
            "the same device keeps the renderer"
        );
        assert!(
            !device_matches(0x1000, 0x2000),
            "a recreated device must force a rebuild"
        );
        assert!(
            !device_matches(0, 0x1000),
            "a missing cached device is never a match"
        );
        assert!(!device_matches(0, 0), "a null pair is never a match");
    }

    #[test]
    fn the_caption_follows_the_client_language() {
        for language in ["russian", "RU", "ru-RU"] {
            assert_eq!(caption_for(language), "ДОСТИЖЕНИЕ ПОЛУЧЕНО", "{language}");
        }
        for language in ["english", "", "en-us", "br"] {
            assert_eq!(caption_for(language), "ACHIEVEMENT UNLOCKED", "{language}");
        }
    }

    #[test]
    fn the_lru_cache_evicts_the_least_recently_used() {
        let mut cache: LruCache<u32, u32> = LruCache::new(2);
        assert_eq!(cache.find(|key| *key == 1), None);
        cache.insert(1, 10);
        cache.insert(2, 20);
        assert_eq!(cache.find(|key| *key == 1), Some(10));
        cache.insert(3, 30);
        assert_eq!(cache.find(|key| *key == 1), Some(10), "a hit protects the entry");
        assert_eq!(
            cache.find(|key| *key == 2),
            None,
            "the least recently used entry is evicted"
        );
        assert_eq!(cache.find(|key| *key == 3), Some(30));
        assert_eq!(cache.len(), 2);
        let mut zero: LruCache<u32, u32> = LruCache::new(0);
        zero.insert(1, 1);
        assert_eq!(zero.find(|key| *key == 1), None, "a zero cap stores nothing");
    }

    #[test]
    fn the_back_buffer_index_prefers_the_live_answer() {
        assert_eq!(back_buffer_index(Some(1), 7, 2), 1);
        assert_eq!(back_buffer_index(None, 3, 2), 1);
        assert_eq!(back_buffer_index(None, 4, 3), 1);
        assert_eq!(back_buffer_index(None, 5, 0), 0, "an unknown count stays on 0");
        assert_eq!(back_buffer_index(None, 0, 0), 0);
    }

    #[test]
    fn draw_failures_are_logged_once_per_kind() {
        let logged: Mutex<Vec<&'static str>> = Mutex::new(Vec::new());
        assert!(first_time(&logged, "rtv"));
        assert!(!first_time(&logged, "rtv"));
        assert!(first_time(&logged, "draw"), "a different kind still logs");
        assert!(!first_time(&logged, "draw"));
        assert!(first_time(&logged, "third"));
    }
}
