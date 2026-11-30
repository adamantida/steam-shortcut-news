use std::collections::HashMap;
use std::ffi::c_void;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::Instant;

use windows::core::{w, Interface, PCSTR, PCWSTR};
use windows_numerics::Vector2;
use windows::Win32::Graphics::Direct2D::Common::{
    D2D1_ALPHA_MODE_PREMULTIPLIED, D2D1_COLOR_F, D2D1_PIXEL_FORMAT, D2D_RECT_F,
};
use windows::Win32::Graphics::Direct2D::{
    D2D1_BITMAP_INTERPOLATION_MODE_LINEAR, D2D1CreateDevice, D2D1CreateFactory,
    D2D1_ANTIALIAS_MODE_PER_PRIMITIVE,
    D2D1_BITMAP_OPTIONS_CANNOT_DRAW, D2D1_BITMAP_OPTIONS_TARGET, D2D1_BITMAP_PROPERTIES1,
    D2D1_DRAW_TEXT_OPTIONS_NONE, D2D1_DEVICE_CONTEXT_OPTIONS_NONE, D2D1_FACTORY_TYPE_SINGLE_THREADED,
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
    DWRITE_FONT_STRETCH_NORMAL, DWRITE_FONT_STYLE_NORMAL, DWRITE_FONT_WEIGHT_NORMAL,
    DWRITE_FONT_WEIGHT_SEMI_BOLD, DWRITE_PARAGRAPH_ALIGNMENT_NEAR,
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

const TOAST_W: f32 = 340.0;
const TOAST_H: f32 = 108.0;
const MARGIN: f32 = 16.0;
const GAP: f32 = 8.0;
const ICON: f32 = 48.0;
const ANIMATION_SECONDS: f32 = 0.18;

/// Toast palette, built in const context. The card is a true neutral black:
/// every channel is identical, so it cannot pick up the blue cast the old fill
/// had, and it matches the client's neutral surfaces.
const CARD_FILL: D2D1_COLOR_F = rgba(0.063, 0.063, 0.063, 0.97);
const CARD_BORDER: D2D1_COLOR_F = rgba(1.0, 1.0, 1.0, 0.08);
const CAPTION: D2D1_COLOR_F = rgba(0.60, 0.60, 0.60, 1.0);
const DESCRIPTION: D2D1_COLOR_F = rgba(0.73, 0.73, 0.73, 1.0);
const FOOTER: D2D1_COLOR_F = rgba(0.56, 0.56, 0.56, 1.0);

/// Soft drop shadow, drawn widest-last: (spread per side, downward offset,
/// alpha). The largest spread (8.0) stays below `MARGIN` (16.0), so the screen
/// edge never cuts the shadow off.
const SHADOW_LAYERS: [(f32, f32, f32); 4] = [
    (2.0, 2.0, 0.10),
    (4.0, 3.0, 0.07),
    (6.0, 5.0, 0.045),
    (8.0, 7.0, 0.03),
];

pub(crate) struct Renderer {
    d2d: ID2D1DeviceContext,
    dwrite: IDWriteFactory,
    wic: IWICImagingFactory,
    caption: IDWriteTextFormat,
    title: IDWriteTextFormat,
    small: IDWriteTextFormat,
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

        let caption = make_format(&dwrite, 10.0, DWRITE_FONT_WEIGHT_SEMI_BOLD)?;
        let title = make_format(&dwrite, 14.0, DWRITE_FONT_WEIGHT_SEMI_BOLD)?;
        let small = make_format(&dwrite, 11.0, DWRITE_FONT_WEIGHT_NORMAL)?;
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
            caption,
            title,
            small,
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
            draw_toasts(
                &self.dwrite,
                &self.d2d,
                &self.caption,
                &self.title,
                &self.small,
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
    caption_format: &IDWriteTextFormat,
    title_format: &IDWriteTextFormat,
    small_format: &IDWriteTextFormat,
    icons: &mut HashMap<PathBuf, ID2D1Bitmap>,
    wic: &IWICImagingFactory,
    toasts: &[Toast],
    width: f32,
    height: f32,
) {
    let now = Instant::now();
    for (index, toast) in toasts.iter().rev().enumerate() {
        let age = now.duration_since(toast.created).as_secs_f32();
        let total = toast.duration.as_secs_f32();
        let appear = (age / ANIMATION_SECONDS).min(1.0);
        let exit = ((total - age) / ANIMATION_SECONDS).min(1.0).max(0.0);
        let alpha = appear * exit;
        if alpha <= 0.0 {
            continue;
        }
        let offset = (1.0 - appear) * 36.0;
        let bottom = MARGIN + index as f32 * (TOAST_H + GAP);
        let left = width - MARGIN - TOAST_W + offset;
        let top = height - bottom - TOAST_H;
        let rect = D2D_RECT_F {
            left,
            top,
            right: left + TOAST_W,
            bottom: top + TOAST_H,
        };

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
            fill(context, &layer, fade(rgba(0.0, 0.0, 0.0, tone), alpha));
        }

        let card = rounded(rect, 6.0);
        fill(context, &card, fade(CARD_FILL, alpha));
        stroke(context, &card, fade(CARD_BORDER, alpha), 1.0);

        // Long names and descriptions must never escape the card: the text
        // layouts trim with an ellipsis and the clip is the last safety net.
        context.PushAxisAlignedClip(&rect, D2D1_ANTIALIAS_MODE_PER_PRIMITIVE);

        let icon_rect = D2D_RECT_F {
            left: left + 12.0,
            top: top + 30.0,
            right: left + 12.0 + ICON,
            bottom: top + 30.0 + ICON,
        };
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
            fill(context, &rounded(icon_rect, 4.0), rgba(0.24, 0.24, 0.24, alpha));
        }

        let text_left = left + 12.0 + ICON + 12.0;
        let text_width = TOAST_W - (ICON + 36.0);

        if !toast.game.is_empty() {
            text(
                dwrite,
                context,
                &caption_text(),
                caption_format,
                D2D_RECT_F {
                    left: text_left,
                    top: top + 12.0,
                    right: text_left + text_width,
                    bottom: top + 26.0,
                },
                fade(CAPTION, alpha),
            );
        }

        text(
            dwrite,
            context,
            &toast.title,
            title_format,
            D2D_RECT_F {
                left: text_left,
                top: top + 28.0,
                right: text_left + text_width,
                bottom: top + 47.0,
            },
            rgba(1.0, 1.0, 1.0, alpha),
        );

        if !toast.description.is_empty() {
            text(
                dwrite,
                context,
                &toast.description,
                small_format,
                D2D_RECT_F {
                    left: text_left,
                    top: top + 49.0,
                    right: text_left + text_width,
                    bottom: top + 79.0,
                },
                fade(DESCRIPTION, alpha),
            );
        }

        if !toast.game.is_empty() {
            text(
                dwrite,
                context,
                &toast.game,
                small_format,
                D2D_RECT_F {
                    left: text_left,
                    top: top + 82.0,
                    right: text_left + text_width,
                    bottom: top + 98.0,
                },
                fade(FOOTER, alpha),
            );
        }

        context.PopAxisAlignedClip();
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
    use super::*;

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
}
