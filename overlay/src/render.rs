use std::collections::HashMap;
use std::ffi::c_void;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::Instant;

use windows::core::{w, Interface, PCWSTR};
use windows::Win32::Graphics::Direct2D::Common::{
    D2D1_ALPHA_MODE_PREMULTIPLIED, D2D1_COLOR_F, D2D1_PIXEL_FORMAT, D2D_RECT_F,
};
use windows::Win32::Graphics::Direct2D::{
    D2D1CreateDevice, D2D1CreateFactory, D2D1_BITMAP_OPTIONS_CANNOT_DRAW, D2D1_BITMAP_OPTIONS_TARGET,
    D2D1_BITMAP_PROPERTIES1, D2D1_DRAW_TEXT_OPTIONS_NONE, D2D1_DEVICE_CONTEXT_OPTIONS_NONE,
    D2D1_FACTORY_TYPE_SINGLE_THREADED, D2D1_INTERPOLATION_MODE_LINEAR, D2D1_ROUNDED_RECT,
    ID2D1Bitmap1, ID2D1Device, ID2D1DeviceContext, ID2D1Factory1, ID2D1SolidColorBrush,
};
use windows::Win32::Graphics::DirectWrite::{
    DWRITE_FONT_STRETCH_NORMAL, DWRITE_FONT_STYLE_NORMAL, DWRITE_FONT_WEIGHT_NORMAL,
    DWRITE_FONT_WEIGHT_SEMI_BOLD, DWRITE_MEASURING_MODE_NATURAL, DWRITE_PARAGRAPH_ALIGNMENT_NEAR,
    DWRITE_TEXT_ALIGNMENT_LEADING, DWRITE_WORD_WRAPPING_NO_WRAP, DWriteCreateFactory,
    DWRITE_FACTORY_TYPE_SHARED, IDWriteFactory, IDWriteTextFormat,
};
use windows::Win32::Graphics::Dxgi::Common::DXGI_FORMAT_B8G8R8A8_UNORM;
use windows::Win32::Graphics::Dxgi::{IDXGIDevice, IDXGISurface, IDXGISwapChain};
use windows::Win32::Graphics::Imaging::{
    CLSID_WICImagingFactory, GUID_WICPixelFormat32bppPBGRA, IWICImagingFactory,
    WICBitmapDitherTypeNone, WICBitmapPaletteTypeCustom, WICDecodeMetadataCacheOnLoad,
};
use windows::Win32::System::Com::{CoCreateInstance, CLSCTX_INPROC_SERVER};
use windows::Win32::Graphics::Direct3D11::ID3D11Device;

use crate::state::{self, Toast};

const TOAST_W: f32 = 340.0;
const TOAST_H: f32 = 92.0;
const MARGIN: f32 = 16.0;
const GAP: f32 = 8.0;
const ICON: f32 = 48.0;
const ANIMATION_SECONDS: f32 = 0.18;

struct Renderer {
    device: ID2D1Device,
    context: ID2D1DeviceContext,
    dwrite: IDWriteFactory,
    wic: IWICImagingFactory,
    target: Option<ID2D1Bitmap1>,
    target_size: (u32, u32),
    caption: IDWriteTextFormat,
    title: IDWriteTextFormat,
    small: IDWriteTextFormat,
    icons: HashMap<PathBuf, ID2D1Bitmap1>,
}

unsafe impl Send for Renderer {}

static RENDERER: Mutex<Option<Renderer>> = Mutex::new(None);
static mut LOGGED_UNSUPPORTED: bool = false;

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

    let get_device: GetDeviceFn = std::mem::transmute(vtable_entry(swapchain, 7));
    let mut dxgi_ptr: *mut c_void = std::ptr::null_mut();
    let hr = get_device(swapchain, &IDXGIDevice::IID, &mut dxgi_ptr);
    if hr.is_err() || dxgi_ptr.is_null() {
        if !LOGGED_UNSUPPORTED {
            LOGGED_UNSUPPORTED = true;
            crate::log::write(&format!("GetDevice failed: 0x{:08x}", hr.0));
        }
        return;
    }
    let dxgi = IDXGIDevice::from_raw(dxgi_ptr);

    let query: QueryFn = std::mem::transmute(vtable_entry(dxgi_ptr, 0));
    let mut device_ptr: *mut c_void = std::ptr::null_mut();
    let hr = query(dxgi_ptr, &ID3D11Device::IID, &mut device_ptr);
    if hr.is_err() || device_ptr.is_null() {
        if !LOGGED_UNSUPPORTED {
            LOGGED_UNSUPPORTED = true;
            crate::log::write(&format!("device is not D3D11 (DX12?): 0x{:08x}", hr.0));
        }
        return;
    }
    let device = ID3D11Device::from_raw(device_ptr);

    let get_buffer: GetBufferFn = std::mem::transmute(vtable_entry(swapchain, 9));
    let mut surface_ptr: *mut c_void = std::ptr::null_mut();
    let hr = get_buffer(swapchain, 0, &IDXGISurface::IID, &mut surface_ptr);
    if hr.is_err() || surface_ptr.is_null() {
        crate::log::write(&format!("GetBuffer failed: 0x{:08x}", hr.0));
        return;
    }
    let surface = IDXGISurface::from_raw(surface_ptr);

    let get_desc: GetSurfaceDescFn = std::mem::transmute(vtable_entry(surface_ptr, 8));
    let mut desc: windows::Win32::Graphics::Dxgi::DXGI_SURFACE_DESC = std::mem::zeroed();
    let hr = get_desc(surface_ptr, &mut desc);
    if hr.is_err() {
        crate::log::write(&format!("surface desc failed: 0x{:08x}", hr.0));
        return;
    }
    let _ = device;
    let mut guard = match RENDERER.lock() {
        Ok(guard) => guard,
        Err(_) => return,
    };
    if guard.is_none() {
        match Renderer::new(&dxgi) {
            Ok(renderer) => *guard = Some(renderer),
            Err(error) => {
                crate::log::write(&format!("D2D init failed: {error}"));
                return;
            }
        }
    }
    let Some(renderer) = guard.as_mut() else { return };
    if let Err(error) = renderer.draw(&surface, desc.Width, desc.Height) {
        crate::log::write(&format!("draw failed: {error}"));
    }
}

impl Renderer {
    unsafe fn new(dxgi: &IDXGIDevice) -> windows::core::Result<Self> {
        crate::log::write("renderer: factory");
        let factory: ID2D1Factory1 =
            D2D1CreateFactory(D2D1_FACTORY_TYPE_SINGLE_THREADED, None)?;
        crate::log::write("renderer: device");
        let device = D2D1CreateDevice(dxgi, None)?;
        crate::log::write("renderer: context");
        let context = device.CreateDeviceContext(D2D1_DEVICE_CONTEXT_OPTIONS_NONE)?;
        crate::log::write("renderer: dwrite");
        let dwrite: IDWriteFactory = DWriteCreateFactory(DWRITE_FACTORY_TYPE_SHARED)?;
        crate::log::write("renderer: wic");
        let wic: IWICImagingFactory =
            CoCreateInstance(&CLSID_WICImagingFactory, None, CLSCTX_INPROC_SERVER)?;

        crate::log::write("renderer: formats");
        let caption = make_format(&dwrite, 10.0, DWRITE_FONT_WEIGHT_SEMI_BOLD)?;
        let title = make_format(&dwrite, 14.0, DWRITE_FONT_WEIGHT_SEMI_BOLD)?;
        let small = make_format(&dwrite, 11.0, DWRITE_FONT_WEIGHT_NORMAL)?;
        crate::log::write("renderer: ready");

        // Keep the factory alive: the device context owns what it needs, but the
        // factory is cheap and avoids a dangling reference on shutdown.
        std::mem::forget(factory);

        Ok(Self {
            device,
            context,
            dwrite,
            wic,
            target: None,
            target_size: (0, 0),
            caption,
            title,
            small,
            icons: HashMap::new(),
        })
    }

    unsafe fn draw(
        &mut self,
        surface: &IDXGISurface,
        width: u32,
        height: u32,
    ) -> windows::core::Result<()> {
        if width == 0 || height == 0 {
            return Ok(());
        }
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
        // The backbuffer rotates after Present, so the target must be recreated
        // from the current buffer every frame.
        let target = self
            .context
            .CreateBitmapFromDxgiSurface(surface, Some(&properties))?;
        self.context.SetTarget(&target);

        let toasts = state::active_toasts();
        if toasts.is_empty() {
            return Ok(());
        }

        self.context.BeginDraw();
        draw_toasts(
            &self.context,
            &self.caption,
            &self.title,
            &self.small,
            &mut self.icons,
            &self.wic,
            &toasts,
            width as f32,
            height as f32,
        );
        self.context.EndDraw(None, None)?;
        self.context.SetTarget(None);
        drop(target);
        Ok(())
    }
}

unsafe fn make_format(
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
    let _ = format.SetWordWrapping(DWRITE_WORD_WRAPPING_NO_WRAP);
    Ok(format)
}

#[allow(clippy::too_many_arguments)]
unsafe fn draw_toasts(
    context: &ID2D1DeviceContext,
    caption_format: &IDWriteTextFormat,
    title_format: &IDWriteTextFormat,
    small_format: &IDWriteTextFormat,
    icons: &mut HashMap<PathBuf, ID2D1Bitmap1>,
    wic: &IWICImagingFactory,
    toasts: &[Toast],
    width: f32,
    height: f32,
) {
    let now = Instant::now();
    for (index, toast) in toasts.iter().enumerate() {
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

        // Shadow.
        let shadow = rounded(D2D_RECT_F {
            top: top + 6.0,
            bottom: rect.bottom + 6.0,
            ..rect
        }, 8.0);
        fill(context, &shadow, color(0.0, 0.0, 0.0, 0.32 * alpha));

        // Card.
        let card = rounded(rect, 6.0);
        fill(context, &card, color(0.075, 0.086, 0.11, 0.97 * alpha));
        stroke(context, &card, color(1.0, 1.0, 1.0, 0.07 * alpha), 1.0);

        // Icon.
        let icon_rect = D2D_RECT_F {
            left: left + 12.0,
            top: top + 22.0,
            right: left + 12.0 + ICON,
            bottom: top + 22.0 + ICON,
        };
        let mut drew_icon = false;
        if let Some(path) = &toast.icon {
            if let Ok(bitmap) = icon_bitmap(context, wic, icons, path) {
                context.DrawBitmap(
                    &bitmap,
                    Some(&icon_rect),
                    alpha,
                    D2D1_INTERPOLATION_MODE_LINEAR,
                    None,
                    None,
                );
                drew_icon = true;
            }
        }
        if !drew_icon {
            let icon_bg = rounded(icon_rect, 4.0);
            fill(context, &icon_bg, color(0.23, 0.25, 0.30, alpha));
        }

        let text_left = left + 12.0 + ICON + 12.0;
        let text_width = TOAST_W - (ICON + 36.0);

        let caption = if toast.game.is_empty() { String::new() } else { caption_text() };
        if !caption.is_empty() {
            text(
                context,
                &caption,
                caption_format,
                D2D_RECT_F {
                    left: text_left,
                    top: top + 14.0,
                    right: text_left + text_width,
                    bottom: top + 28.0,
                },
                color(0.56, 0.60, 0.63, alpha),
            );
        }

        text(
            context,
            &toast.title,
            title_format,
            D2D_RECT_F {
                left: text_left,
                top: top + 30.0,
                right: text_left + text_width,
                bottom: top + 48.0,
            },
            color(1.0, 1.0, 1.0, alpha),
        );

        if !toast.description.is_empty() {
            text(
                context,
                &toast.description,
                small_format,
                D2D_RECT_F {
                    left: text_left,
                    top: top + 50.0,
                    right: text_left + text_width,
                    bottom: top + 84.0,
                },
                color(0.72, 0.75, 0.78, alpha),
            );
        }

        if !toast.game.is_empty() {
            text(
                context,
                &toast.game,
                small_format,
                D2D_RECT_F {
                    left: text_left,
                    top: top + 66.0,
                    right: text_left + text_width,
                    bottom: top + 84.0,
                },
                color(0.55, 0.58, 0.62, alpha),
            );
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
    context: &ID2D1DeviceContext,
    value: &str,
    format: &IDWriteTextFormat,
    rect: D2D_RECT_F,
    color: D2D1_COLOR_F,
) {
    if value.is_empty() {
        return;
    }
    let brush = match solid(context, color) {
        Ok(brush) => brush,
        Err(_) => return,
    };
    let utf16: Vec<u16> = value.encode_utf16().collect();
    context.DrawText(
        &utf16,
        format,
        &rect,
        &brush,
        D2D1_DRAW_TEXT_OPTIONS_NONE,
        DWRITE_MEASURING_MODE_NATURAL,
    );
}

unsafe fn fill(context: &ID2D1DeviceContext, rect: &D2D1_ROUNDED_RECT, color: D2D1_COLOR_F) {
    if let Ok(brush) = solid(context, color) {
        context.FillRoundedRectangle(rect, &brush);
    }
}

unsafe fn stroke(
    context: &ID2D1DeviceContext,
    rect: &D2D1_ROUNDED_RECT,
    color: D2D1_COLOR_F,
    width: f32,
) {
    if let Ok(brush) = solid(context, color) {
        context.DrawRoundedRectangle(rect, &brush, width, None);
    }
}

unsafe fn solid(
    context: &ID2D1DeviceContext,
    color: D2D1_COLOR_F,
) -> windows::core::Result<ID2D1SolidColorBrush> {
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
    context: &ID2D1DeviceContext,
    wic: &IWICImagingFactory,
    cache: &mut HashMap<PathBuf, ID2D1Bitmap1>,
    path: &Path,
) -> windows::core::Result<ID2D1Bitmap1> {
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
