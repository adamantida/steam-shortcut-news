use std::collections::HashMap;
use std::ffi::c_void;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::Instant;

use windows::core::{w, Interface, PCSTR, PCWSTR};
use windows_numerics::{Matrix3x2, Vector2};
use windows::Win32::Graphics::Direct2D::Common::{
    D2D1_ALPHA_MODE_PREMULTIPLIED, D2D1_COLOR_F, D2D1_GRADIENT_STOP, D2D1_PIXEL_FORMAT, D2D_RECT_F,
};
use windows::Win32::Graphics::Direct2D::{
    D2D1_BITMAP_INTERPOLATION_MODE_LINEAR, D2D1CreateDevice, D2D1CreateFactory,
    D2D1_ANTIALIAS_MODE_PER_PRIMITIVE,
    D2D1_BITMAP_OPTIONS_CANNOT_DRAW, D2D1_BITMAP_OPTIONS_TARGET, D2D1_BITMAP_PROPERTIES1,
    D2D1_DRAW_TEXT_OPTIONS_NONE, D2D1_DEVICE_CONTEXT_OPTIONS_NONE, D2D1_EXTEND_MODE_CLAMP,
    D2D1_FACTORY_TYPE_SINGLE_THREADED, D2D1_GAMMA_2_2, D2D1_LINEAR_GRADIENT_BRUSH_PROPERTIES,
    D2D1_ROUNDED_RECT, ID2D1Bitmap, ID2D1Bitmap1,
    ID2D1DeviceContext, ID2D1Factory1, ID2D1RenderTarget, ID2D1SolidColorBrush,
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
    DWRITE_FONT_STRETCH_NORMAL, DWRITE_FONT_STYLE_NORMAL, DWRITE_FONT_WEIGHT_BOLD,
    DWRITE_FONT_WEIGHT_NORMAL, DWRITE_FONT_WEIGHT_SEMI_BOLD, DWRITE_PARAGRAPH_ALIGNMENT_NEAR,
    DWRITE_TEXT_ALIGNMENT_LEADING, DWRITE_TRIMMING, DWRITE_TRIMMING_GRANULARITY_CHARACTER,
    DWRITE_WORD_WRAPPING_WRAP, DWriteCreateFactory, DWRITE_FACTORY_TYPE_SHARED, IDWriteFactory,
    IDWriteTextFormat,
};
use windows::Win32::Graphics::Dxgi::Common::DXGI_FORMAT_B8G8R8A8_UNORM;
use windows::Win32::Graphics::Dxgi::{IDXGIDevice, IDXGISurface};
use windows::Win32::Graphics::Imaging::{
    CLSID_WICImagingFactory, GUID_WICPixelFormat32bppPBGRA, IWICImagingFactory,
    WICBitmapDitherTypeNone, WICBitmapPaletteTypeCustom, WICDecodeMetadataCacheOnLoad,
};
use windows::Win32::System::Com::{CoCreateInstance, CLSCTX_INPROC_SERVER};

use crate::state::{self, Toast};

/// Base toast geometry at a 1080p backbuffer; every size below is scaled by
/// `toast_scale`, so the card keeps the same visual weight at any resolution.
const TOAST_W: f32 = 380.0;
const TOAST_H: f32 = 112.0;
const MARGIN: f32 = 20.0;
const GAP: f32 = 10.0;
const ICON: f32 = 64.0;
const RADIUS: f32 = 10.0;
const ANIMATION_SECONDS: f32 = 0.22;
/// The exit is quicker than the entrance, so the card is gone before it is.
const EXIT_SECONDS: f32 = 0.14;
/// Distance the card travels while it slides in from the right edge.
const SLIDE: f32 = 48.0;
/// Rear cards of the stack step inwards and dim; their text is never squashed.
const STACK_OFFSET: f32 = 6.0;
const STACK_ALPHA: f32 = 0.55;
const STACK_LIMIT: usize = 3;
/// The scale is relative to a 1080p backbuffer, clamped so 720p stays legible
/// and 4K does not turn the card into a billboard.
const BASE_HEIGHT: f32 = 1080.0;
const MIN_SCALE: f32 = 0.85;
const MAX_SCALE: f32 = 1.5;

/// Base type sizes; the active scale multiplies them.
const CAPTION_SIZE: f32 = 10.5;
const TITLE_SIZE: f32 = 16.0;
const DESCRIPTION_SIZE: f32 = 11.5;
const GAME_SIZE: f32 = 10.5;

// Palette shared with `frontend/core/theme.ts`, so the client toast and the
// in-game toast read as one design.
const CARD_TOP: (f32, f32, f32) = (0.106, 0.157, 0.220); // #1b2838
const CARD_BOTTOM: (f32, f32, f32) = (0.055, 0.078, 0.106); // #0e141b
const CARD_SOLID: (f32, f32, f32) = (0.075, 0.110, 0.157);
const GOLD_RGB: (f32, f32, f32) = (0.894, 0.655, 0.290); // #e4a74a
const TEXT_RGB: (f32, f32, f32) = (0.722, 0.714, 0.706); // #b8b6b4
const MUTED_RGB: (f32, f32, f32) = (0.561, 0.596, 0.627); // #8f98a0
const TILE_TOP: (f32, f32, f32) = (0.165, 0.278, 0.369); // #2a475e

/// One resolved set of toast sizes for the current backbuffer height.
#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) struct ToastMetrics {
    pub w: f32,
    pub h: f32,
    pub margin: f32,
    pub gap: f32,
    pub icon: f32,
    pub radius: f32,
    pub scale: f32,
}

impl ToastMetrics {
    /// Card width for a `width` pixel target: never wider than the design width
    /// and never closer than one margin to either screen edge.
    pub(crate) fn card_width(&self, width: f32) -> f32 {
        (width - 2.0 * self.margin).max(1.0).min(self.w)
    }
}

/// Toast scale for a backbuffer height: 1080p is 1.0, 720p clamps to 0.85 and
/// 4K clamps to 1.5.
pub(crate) fn toast_scale(height: f32) -> f32 {
    (height / BASE_HEIGHT).clamp(MIN_SCALE, MAX_SCALE)
}

pub(crate) fn toast_metrics(height: f32) -> ToastMetrics {
    let scale = toast_scale(height);
    ToastMetrics {
        w: TOAST_W * scale,
        h: TOAST_H * scale,
        margin: MARGIN * scale,
        gap: GAP * scale,
        icon: ICON * scale,
        radius: RADIUS * scale,
        scale,
    }
}

/// Ease-out cubic: quick start, soft landing. Only the deceleration matters and
/// the curve never overshoots, so the card does not jitter as it lands.
fn ease_out(progress: f32) -> f32 {
    let progress = progress.clamp(0.0, 1.0);
    let inverse = 1.0 - progress;
    1.0 - inverse * inverse * inverse
}

/// The DirectWrite formats the card draws with, rebuilt whenever the backbuffer
/// height changes the scale. Text that ignored the scale would be tiny on 4K
/// and oversized on 720p.
pub(crate) struct ToastFonts {
    pub caption: IDWriteTextFormat,
    pub title: IDWriteTextFormat,
    pub description: IDWriteTextFormat,
    pub game: IDWriteTextFormat,
    scale: f32,
}

impl ToastFonts {
    pub(crate) unsafe fn new(dwrite: &IDWriteFactory) -> windows::core::Result<Self> {
        Self::for_scale(dwrite, 1.0)
    }

    unsafe fn for_scale(dwrite: &IDWriteFactory, scale: f32) -> windows::core::Result<Self> {
        Ok(Self {
            caption: make_format(dwrite, CAPTION_SIZE * scale, DWRITE_FONT_WEIGHT_BOLD)?,
            title: make_format(dwrite, TITLE_SIZE * scale, DWRITE_FONT_WEIGHT_SEMI_BOLD)?,
            description: make_format(dwrite, DESCRIPTION_SIZE * scale, DWRITE_FONT_WEIGHT_NORMAL)?,
            game: make_format(dwrite, GAME_SIZE * scale, DWRITE_FONT_WEIGHT_NORMAL)?,
            scale,
        })
    }

    /// Rebuild the formats when the height changed the scale. A failure keeps
    /// the previous formats, so a bad rebuild never blanks the toast.
    pub(crate) unsafe fn ensure(
        &mut self,
        dwrite: &IDWriteFactory,
        height: f32,
    ) -> windows::core::Result<()> {
        let scale = toast_scale(height);
        if (self.scale - scale).abs() < 0.001 {
            return Ok(());
        }
        *self = Self::for_scale(dwrite, scale)?;
        Ok(())
    }
}

pub(crate) struct Renderer {
    d2d: ID2D1DeviceContext,
    dwrite: IDWriteFactory,
    wic: IWICImagingFactory,
    fonts: ToastFonts,
    icons: HashMap<PathBuf, ID2D1Bitmap>,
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

unsafe fn vtable_entry(ptr: *mut c_void, index: usize) -> usize {
    let vtable = *(ptr as *const *const usize);
    *vtable.add(index)
}

pub unsafe fn on_present(swapchain: *mut c_void) {
    if swapchain.is_null() {
        return;
    }

    // The renderer costs a device and a shader compile. A game that never
    // unlocks anything must not pay for it.
    if state::active_toasts().is_empty() {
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

    if state::config().dx12 && crate::dx12::on_present(swapchain) {
        return;
    }

    static UNKNOWN: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
    if !UNKNOWN.swap(true, std::sync::atomic::Ordering::SeqCst) {
        crate::log::write("present: unknown swapchain device, overlay disabled");
    }
    crate::hook::deactivate();
}

unsafe fn draw_d3d11(swapchain: *mut c_void, dxgi: &IDXGIDevice, device: &ID3D11Device) {
    let Ok(d3d_context) = device.GetImmediateContext() else { return };

    let get_buffer: GetBufferFn = std::mem::transmute(vtable_entry(swapchain, 9));
    let mut surface_ptr: *mut c_void = std::ptr::null_mut();
    let hr = get_buffer(swapchain, 0, &IDXGISurface::IID, &mut surface_ptr);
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
    if guard.is_none() {
        match Renderer::new(dxgi, device, &d3d_context) {
            Ok(renderer) => *guard = Some(renderer),
            Err(error) => {
                crate::log::write(&format!("D2D init failed: {error}"));
                return;
            }
        }
    }
    let Some(renderer) = guard.as_mut() else { return };

    let query: QueryFn = std::mem::transmute(vtable_entry(surface_ptr, 0));
    let mut texture_ptr: *mut c_void = std::ptr::null_mut();
    let hr = query(surface_ptr, &ID3D11Texture2D::IID, &mut texture_ptr);
    if hr.is_err() || texture_ptr.is_null() {
        return;
    }
    let backbuffer = ID3D11Texture2D::from_raw(texture_ptr);

    let mut rtv: Option<ID3D11RenderTargetView> = None;
    if let Err(error) = renderer
        .device
        .CreateRenderTargetView(&backbuffer, None, Some(&mut rtv))
    {
        log_draw_failure(&format!("rtv failed: {error}"));
        return;
    }
    let Some(rtv) = rtv else { return };

    let _ = &surface;
    match renderer.draw(&rtv, desc.Width, desc.Height) {
        Ok(true) => state::note_renderer("dx11"),
        Ok(false) => {}
        Err(error) => log_draw_failure(&format!("draw failed: {error}")),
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
/// file every frame.
fn log_draw_failure(message: &str) {
    use std::sync::atomic::{AtomicBool, Ordering};
    static LOGGED: AtomicBool = AtomicBool::new(false);
    if !LOGGED.swap(true, Ordering::SeqCst) {
        crate::log::write(message);
    }
}

impl Renderer {
    pub(crate) unsafe fn new(
        dxgi: &IDXGIDevice,
        device: &ID3D11Device,
        context: &ID3D11DeviceContext,
    ) -> windows::core::Result<Self> {
        let factory: ID2D1Factory1 =
            D2D1CreateFactory(D2D1_FACTORY_TYPE_SINGLE_THREADED, None)?;
        let d2d_device = D2D1CreateDevice(dxgi, None)?;
        let d2d = d2d_device.CreateDeviceContext(D2D1_DEVICE_CONTEXT_OPTIONS_NONE)?;
        let dwrite: IDWriteFactory = DWriteCreateFactory(DWRITE_FACTORY_TYPE_SHARED)?;
        let wic: IWICImagingFactory =
            CoCreateInstance(&CLSID_WICImagingFactory, None, CLSCTX_INPROC_SERVER)?;

        let fonts = ToastFonts::new(&dwrite)?;
        std::mem::forget(factory);

        let vertex_shader = compile_vertex_shader(&device)?;
        let pixel_shader = compile_pixel_shader(&device)?;
        let sampler = create_sampler(&device)?;
        let blend = create_blend(&device)?;
        let raster = create_raster(&device)?;

        Ok(Self {
            d2d,
            dwrite,
            wic,
            fonts,
            icons: HashMap::new(),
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
            // The card and the type scale together; a resolution change rebuilds
            // the four formats before anything is drawn.
            if let Err(error) = self.fonts.ensure(&self.dwrite, height as f32) {
                log_draw_failure(&format!("toast text scale failed: {error}"));
            }
            draw_toasts(
                &self.dwrite,
                &self.d2d,
                &self.fonts,
                &mut self.icons,
                &self.wic,
                &toasts,
                width as f32,
                height as f32,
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

#[allow(clippy::too_many_arguments)]
pub(crate) unsafe fn draw_toasts(
    dwrite: &IDWriteFactory,
    context: &ID2D1RenderTarget,
    fonts: &ToastFonts,
    icons: &mut HashMap<PathBuf, ID2D1Bitmap>,
    wic: &IWICImagingFactory,
    toasts: &[Toast],
    width: f32,
    height: f32,
) {
    let metrics = toast_metrics(height);
    let card_width = metrics.card_width(width);
    let now = Instant::now();

    for (index, toast) in toasts.iter().rev().take(STACK_LIMIT).enumerate() {
        let age = now.duration_since(toast.created).as_secs_f32();
        let total = toast.duration.as_secs_f32();
        let appear = ease_out(age / ANIMATION_SECONDS);
        let exit = ease_out((total - age) / EXIT_SECONDS);
        // Rear cards dim instead of shrinking, so their text stays readable.
        let dim = if index == 0 { 1.0 } else { STACK_ALPHA };
        let alpha = appear * exit * dim;
        if alpha <= 0.0 {
            continue;
        }

        // The newest card sits on the bottom edge; older ones stack upwards and
        // step inwards, which reads as depth instead of as a list.
        let stack = index as f32;
        let slide = (1.0 - appear) * SLIDE * metrics.scale;
        let stagger = stack * STACK_OFFSET * metrics.scale;
        let left = width - metrics.margin - card_width + slide - stagger;
        let bottom = metrics.margin + stack * (metrics.h + metrics.gap);
        let top = height - bottom - metrics.h;
        let rect = D2D_RECT_F {
            left,
            top,
            right: left + card_width,
            bottom: top + metrics.h,
        };

        // 0.97 -> 1.0 while the card slides in. The anchor is the screen edge, so
        // the card grows out of the corner instead of out of its own centre.
        let grow = 0.97 + 0.03 * appear;
        if grow < 0.9999 {
            context.SetTransform(&Matrix3x2::scale_around(
                grow,
                grow,
                Vector2 {
                    X: rect.right,
                    Y: rect.top + metrics.h * 0.5,
                },
            ));
        }

        // Soft shadow: three stacked translucent rounded rects instead of a blur,
        // which no D2D render target offers directly.
        for (spread, darkness) in [(2.0_f32, 0.22_f32), (5.0, 0.13), (9.0, 0.07)] {
            let spread = spread * metrics.scale;
            let shadow = rounded(
                D2D_RECT_F {
                    left: rect.left - spread * 0.4,
                    right: rect.right + spread * 0.4,
                    top: rect.top + spread * 0.5,
                    bottom: rect.bottom + spread * 1.3,
                },
                metrics.radius + spread * 0.4,
            );
            fill(context, &shadow, color(0.0, 0.0, 0.0, darkness * alpha));
        }

        let card = rounded(rect, metrics.radius);
        let card_alpha = 0.97 * alpha;
        let card_top = color(CARD_TOP.0, CARD_TOP.1, CARD_TOP.2, card_alpha);
        let card_bottom = color(CARD_BOTTOM.0, CARD_BOTTOM.1, CARD_BOTTOM.2, card_alpha);
        if !fill_gradient(context, &card, card_top, card_bottom) {
            // A target that cannot build a gradient still gets a readable card.
            fill(
                context,
                &card,
                color(CARD_SOLID.0, CARD_SOLID.1, CARD_SOLID.2, card_alpha),
            );
        }

        // 1px inner highlight: the card edge catches the light from above.
        stroke(
            context,
            &rounded(
                D2D_RECT_F {
                    left: rect.left + 0.5,
                    top: rect.top + 0.5,
                    right: rect.right - 0.5,
                    bottom: rect.bottom - 0.5,
                },
                (metrics.radius - 0.5).max(0.0),
            ),
            color(1.0, 1.0, 1.0, 0.08 * alpha),
            1.0,
        );

        // Gold bar: the "just unlocked" accent along the left edge.
        let bar_width = 3.0 * metrics.scale;
        let bar = rounded(
            D2D_RECT_F {
                left: rect.left + 0.5,
                top: rect.top + 10.0 * metrics.scale,
                right: rect.left + 0.5 + bar_width,
                bottom: rect.bottom - 10.0 * metrics.scale,
            },
            bar_width * 0.5,
        );
        let gold = color(GOLD_RGB.0, GOLD_RGB.1, GOLD_RGB.2, alpha);
        let gold_deep = color(GOLD_RGB.0 * 0.7, GOLD_RGB.1 * 0.7, GOLD_RGB.2 * 0.7, alpha);
        if !fill_gradient(context, &bar, gold, gold_deep) {
            fill(context, &bar, gold);
        }

        // Long names and descriptions must never escape the card: the text
        // layouts trim with an ellipsis and the clip is the last safety net.
        context.PushAxisAlignedClip(&rect, D2D1_ANTIALIAS_MODE_PER_PRIMITIVE);

        let pad = 16.0 * metrics.scale;
        let icon_left = rect.left + pad;
        let icon_top = rect.top + (metrics.h - metrics.icon) * 0.5;
        let icon_rect = D2D_RECT_F {
            left: icon_left,
            top: icon_top,
            right: icon_left + metrics.icon,
            bottom: icon_top + metrics.icon,
        };
        let icon_frame = rounded(icon_rect, metrics.radius);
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
            // No cached icon (offline, no API key): a gradient tile, not a gray box.
            let tile_top = color(TILE_TOP.0, TILE_TOP.1, TILE_TOP.2, alpha);
            let tile_bottom = color(CARD_BOTTOM.0, CARD_BOTTOM.1, CARD_BOTTOM.2, alpha);
            if !fill_gradient(context, &icon_frame, tile_top, tile_bottom) {
                fill(context, &icon_frame, tile_top);
            }
        }
        stroke(context, &icon_frame, color(1.0, 1.0, 1.0, 0.12 * alpha), 1.0);

        let scale = metrics.scale;
        let text_left = icon_left + metrics.icon + 14.0 * scale;
        let text_width = (rect.right - pad - text_left).max(1.0);
        let text_right = text_left + text_width;

        if !toast.game.is_empty() {
            text(
                dwrite,
                context,
                &caption_text(),
                &fonts.caption,
                D2D_RECT_F {
                    left: text_left,
                    top: rect.top + 12.0 * scale,
                    right: text_right,
                    bottom: rect.top + 27.0 * scale,
                },
                color(GOLD_RGB.0, GOLD_RGB.1, GOLD_RGB.2, alpha),
            );
        }

        text(
            dwrite,
            context,
            &toast.title,
            &fonts.title,
            D2D_RECT_F {
                left: text_left,
                top: rect.top + 27.0 * scale,
                right: text_right,
                bottom: rect.top + 51.0 * scale,
            },
            color(1.0, 1.0, 1.0, alpha),
        );

        if !toast.description.is_empty() {
            text(
                dwrite,
                context,
                &toast.description,
                &fonts.description,
                D2D_RECT_F {
                    left: text_left,
                    top: rect.top + 52.0 * scale,
                    right: text_right,
                    bottom: rect.top + 87.0 * scale,
                },
                color(TEXT_RGB.0, TEXT_RGB.1, TEXT_RGB.2, 0.72 * alpha),
            );
        }

        if !toast.game.is_empty() {
            text(
                dwrite,
                context,
                &toast.game,
                &fonts.game,
                D2D_RECT_F {
                    left: text_left,
                    top: rect.top + 88.0 * scale,
                    right: text_right,
                    bottom: rect.top + 103.0 * scale,
                },
                color(MUTED_RGB.0, MUTED_RGB.1, MUTED_RGB.2, 0.55 * alpha),
            );
        }

        context.PopAxisAlignedClip();
        if grow < 0.9999 {
            context.SetTransform(&Matrix3x2::identity());
        }
    }
}

fn caption_text() -> String {
    let language = state::config().language.to_lowercase();
    if language.starts_with("ru") {
        "ДОСТИЖЕНИЕ ПОЛУЧЕНО".to_string()
    } else {
        "ACHIEVEMENT UNLOCKED".to_string()
    }
}

unsafe fn text(
    dwrite: &IDWriteFactory,
    context: &ID2D1RenderTarget,
    value: &str,
    format: &IDWriteTextFormat,
    rect: D2D_RECT_F,
    color: D2D1_COLOR_F,
) {
    if value.is_empty() {
        return;
    }
    let width = (rect.right - rect.left).max(1.0);
    let height = (rect.bottom - rect.top).max(1.0);
    let utf16: Vec<u16> = value.encode_utf16().collect();
    let Ok(layout) = dwrite.CreateTextLayout(&utf16, format, width, height) else { return };
    let _ = layout.SetWordWrapping(DWRITE_WORD_WRAPPING_WRAP);
    let trimming = DWRITE_TRIMMING {
        granularity: DWRITE_TRIMMING_GRANULARITY_CHARACTER,
        delimiter: 0,
        delimiterCount: 0,
    };
    if let Ok(sign) = dwrite.CreateEllipsisTrimmingSign(format) {
        let _ = layout.SetTrimming(&trimming, &sign);
    }
    let Ok(brush) = solid(context, color) else { return };
    context.DrawTextLayout(
        Vector2 {
            X: rect.left,
            Y: rect.top,
        },
        &layout,
        &brush,
        D2D1_DRAW_TEXT_OPTIONS_NONE,
    );
}

unsafe fn fill(context: &ID2D1RenderTarget, rect: &D2D1_ROUNDED_RECT, color: D2D1_COLOR_F) {
    if let Ok(brush) = solid(context, color) {
        context.FillRoundedRectangle(rect, &brush);
    }
}

unsafe fn stroke(context: &ID2D1RenderTarget, rect: &D2D1_ROUNDED_RECT, color: D2D1_COLOR_F, width: f32) {
    if let Ok(brush) = solid(context, color) {
        context.DrawRoundedRectangle(rect, &brush, width, None);
    }
}

/// Fill a rounded rect with a vertical two-stop gradient. Returns false when
/// the target refused the brush, so the caller can fall back to a solid fill.
unsafe fn fill_gradient(
    context: &ID2D1RenderTarget,
    rect: &D2D1_ROUNDED_RECT,
    top: D2D1_COLOR_F,
    bottom: D2D1_COLOR_F,
) -> bool {
    let stops = [
        D2D1_GRADIENT_STOP {
            position: 0.0,
            color: top,
        },
        D2D1_GRADIENT_STOP {
            position: 1.0,
            color: bottom,
        },
    ];
    let Ok(collection) =
        context.CreateGradientStopCollection(&stops, D2D1_GAMMA_2_2, D2D1_EXTEND_MODE_CLAMP)
    else {
        return false;
    };
    let properties = D2D1_LINEAR_GRADIENT_BRUSH_PROPERTIES {
        startPoint: Vector2 {
            X: rect.rect.left,
            Y: rect.rect.top,
        },
        endPoint: Vector2 {
            X: rect.rect.left,
            Y: rect.rect.bottom,
        },
    };
    let Ok(brush) = context.CreateLinearGradientBrush(&properties, None, &collection) else {
        return false;
    };
    context.FillRoundedRectangle(rect, &brush);
    true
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

fn color(r: f32, g: f32, b: f32, a: f32) -> D2D1_COLOR_F {
    D2D1_COLOR_F { r, g, b, a }
}

unsafe fn icon_bitmap(
    context: &ID2D1RenderTarget,
    wic: &IWICImagingFactory,
    cache: &mut HashMap<PathBuf, ID2D1Bitmap>,
    path: &Path,
) -> windows::core::Result<ID2D1Bitmap> {
    if let Some(bitmap) = cache.get(path) {
        return Ok(bitmap.clone());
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
    use super::{
        ease_out, toast_metrics, toast_scale, MAX_SCALE, MIN_SCALE, TOAST_H, TOAST_W,
    };

    #[test]
    fn the_scale_is_clamped_at_both_ends() {
        assert!((toast_scale(1080.0) - 1.0).abs() < 1e-6);
        assert!((toast_scale(2160.0) - MAX_SCALE).abs() < 1e-6);
        // 720p would be 0.667 and 480p 0.444: both clamp to the floor instead
        // of turning the card into an unreadable stamp.
        assert!((toast_scale(720.0) - MIN_SCALE).abs() < 1e-6);
        assert!((toast_scale(480.0) - MIN_SCALE).abs() < 1e-6);
        assert!((toast_scale(0.0) - MIN_SCALE).abs() < 1e-6);
        // 1440p stays inside the clamp band and is not pinned to either end.
        let scale = toast_scale(1440.0);
        assert!(scale > MIN_SCALE && scale < MAX_SCALE);
        assert!((scale - 4.0 / 3.0).abs() < 1e-6);
    }

    #[test]
    fn the_card_and_the_stack_fit_the_screen() {
        for height in [720.0_f32, 1080.0, 1440.0, 2160.0] {
            let metrics = toast_metrics(height);
            for width in [320.0_f32, 640.0, 1280.0, 1920.0, 3840.0] {
                let card = metrics.card_width(width);
                assert!(card > 0.0, "card {card} at {width}x{height}");
                assert!(card <= metrics.w + 1e-3, "card wider than the design");
                assert!(
                    card + 2.0 * metrics.margin <= width + 1e-3,
                    "card {card} plus margins does not fit {width}",
                );
            }
            // A full stack of three cards has to stay inside the screen too.
            let stack = 2.0 * metrics.margin + 3.0 * metrics.h + 2.0 * metrics.gap;
            assert!(stack <= height, "stack {stack} does not fit {height}");
        }
    }

    #[test]
    fn a_narrow_target_still_gets_a_usable_card() {
        let metrics = toast_metrics(1080.0);
        // Wide enough for the design width: the card keeps it.
        assert!((metrics.card_width(3840.0) - TOAST_W).abs() < 1e-3);
        assert!((metrics.h - TOAST_H).abs() < 1e-3);
        // Narrower than design + margins: the card gives way, never inverts.
        let card = metrics.card_width(200.0);
        assert!(card > 0.0);
        assert!((card - (200.0 - 2.0 * metrics.margin)).abs() < 1e-3);
        assert!(metrics.card_width(0.0) > 0.0);
    }

    #[test]
    fn icon_and_radius_stay_positive_at_every_height() {
        for height in [0.0_f32, 480.0, 720.0, 1080.0, 1440.0, 2160.0, 4320.0] {
            let metrics = toast_metrics(height);
            assert!(metrics.icon > 0.0, "icon at {height}");
            assert!(metrics.radius > 0.0, "radius at {height}");
            assert!(metrics.w > 0.0, "width at {height}");
            assert!(metrics.h > 0.0, "height at {height}");
            assert!(metrics.margin > 0.0, "margin at {height}");
            assert!(metrics.gap >= 0.0, "gap at {height}");
            assert!(metrics.scale >= MIN_SCALE && metrics.scale <= MAX_SCALE);
        }
    }

    #[test]
    fn the_easing_starts_at_zero_and_lands_on_one() {
        assert!(ease_out(0.0) <= 1e-6);
        assert!((ease_out(1.0) - 1.0).abs() < 1e-6);
        // Progress outside the animation window must not overshoot.
        assert!(ease_out(-1.0).abs() < 1e-6);
        assert!((ease_out(2.0) - 1.0).abs() < 1e-6);
        // Ease-out runs ahead of linear but never past the end point.
        for step in 0..=10 {
            let progress = step as f32 / 10.0;
            let eased = ease_out(progress);
            assert!(eased + 1e-6 >= progress);
            assert!(eased <= 1.0 + 1e-6);
        }
    }
}
