//! Renders the toast layer into a plain BGRA bitmap.
//!
//! Both the D3D12 and the Vulkan backend need the same picture and neither wants
//! a second graphics device, so the toasts are drawn by Direct2D into a WIC
//! bitmap on the CPU and the result is uploaded as a texture. The D2D drawing
//! code is the one the D3D11 backend uses, so all three renderers look alike.

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::Mutex;
use std::time::Instant;

use windows::Win32::Graphics::Direct2D::Common::{
    D2D1_ALPHA_MODE_PREMULTIPLIED, D2D1_COLOR_F, D2D1_PIXEL_FORMAT,
};
use windows::Win32::Graphics::Direct2D::{
    D2D1CreateFactory, D2D1_FACTORY_TYPE_SINGLE_THREADED, D2D1_RENDER_TARGET_PROPERTIES,
    D2D1_RENDER_TARGET_TYPE_DEFAULT, D2D1_RENDER_TARGET_USAGE_NONE, ID2D1Bitmap, ID2D1Factory1,
    ID2D1RenderTarget,
};
use windows::Win32::Graphics::DirectWrite::{
    DWRITE_FACTORY_TYPE_SHARED, DWRITE_FONT_WEIGHT_NORMAL, DWRITE_FONT_WEIGHT_SEMI_BOLD,
    DWriteCreateFactory, IDWriteFactory, IDWriteTextFormat,
};
use windows::Win32::Graphics::Dxgi::Common::DXGI_FORMAT_B8G8R8A8_UNORM;
use windows::Win32::Graphics::Imaging::{
    CLSID_WICImagingFactory, GUID_WICPixelFormat32bppPBGRA, IWICImagingFactory, WICBitmapCacheOnLoad,
};
use windows::Win32::System::Com::{CoCreateInstance, CLSCTX_INPROC_SERVER};

use crate::state;

/// One finished frame of the toast layer.
pub struct ToastImage {
    pub width: u32,
    pub height: u32,
    /// BGRA, premultiplied alpha, `width * height * 4` bytes.
    pub pixels: Vec<u8>,
}

struct Surface {
    target: ID2D1RenderTarget,
    bitmap: windows::Win32::Graphics::Imaging::IWICBitmap,
    size: (u32, u32),
}

struct Painter {
    factory: ID2D1Factory1,
    dwrite: IDWriteFactory,
    wic: IWICImagingFactory,
    caption: IDWriteTextFormat,
    title: IDWriteTextFormat,
    small: IDWriteTextFormat,
    /// Decoded achievement icons, keyed by path. It has to outlive a single
    /// frame: a present must never redraw by re-decoding a PNG from disk.
    icons: HashMap<PathBuf, ID2D1Bitmap>,
    /// Bottom offset of every toast on screen, keyed by its creation time.
    /// It lives here so the D3D12 path reflows exactly like the D3D11 one.
    offsets: HashMap<Instant, f32>,
    last_frame: Option<Instant>,
    surface: Option<Surface>,
}

static PAINTER: Mutex<Option<Painter>> = Mutex::new(None);

// The COM objects are only ever used under the mutex above, on the thread that
// holds it, so moving the painter between threads is safe.
unsafe impl Send for Painter {}

/// Draw the active toasts into a fresh bitmap. `None` when nothing is on screen
/// or the software target is unavailable, which simply skips this frame.
pub fn render(width: u32, height: u32) -> Option<ToastImage> {
    if width == 0 || height == 0 {
        return None;
    }
    let toasts = state::active_toasts();
    if toasts.is_empty() {
        return None;
    }

    let mut guard = match PAINTER.lock() {
        Ok(guard) => guard,
        Err(poisoned) => poisoned.into_inner(),
    };
    if guard.is_none() {
        match unsafe { Painter::new() } {
            Ok(painter) => *guard = Some(painter),
            Err(error) => {
                crate::log::write(&format!("toast image init failed: {error}"));
                return None;
            }
        }
    }
    let painter = guard.as_mut()?;
    unsafe { painter.draw(&toasts, width, height) }
}

impl Painter {
    unsafe fn new() -> windows::core::Result<Self> {
        let factory: ID2D1Factory1 = D2D1CreateFactory(D2D1_FACTORY_TYPE_SINGLE_THREADED, None)?;
        let dwrite: IDWriteFactory = DWriteCreateFactory(DWRITE_FACTORY_TYPE_SHARED)?;
        let wic: IWICImagingFactory =
            CoCreateInstance(&CLSID_WICImagingFactory, None, CLSCTX_INPROC_SERVER)?;
        let caption = crate::render::make_format(&dwrite, 10.0, DWRITE_FONT_WEIGHT_SEMI_BOLD)?;
        let title = crate::render::make_format(&dwrite, 14.0, DWRITE_FONT_WEIGHT_SEMI_BOLD)?;
        let small = crate::render::make_format(&dwrite, 11.0, DWRITE_FONT_WEIGHT_NORMAL)?;
        Ok(Self {
            factory,
            dwrite,
            wic,
            caption,
            title,
            small,
            icons: HashMap::new(),
            offsets: HashMap::new(),
            last_frame: None,
            surface: None,
        })
    }

    unsafe fn draw(
        &mut self,
        toasts: &[state::Toast],
        width: u32,
        height: u32,
    ) -> Option<ToastImage> {
        let now = Instant::now();
        let dt = crate::render::frame_delta(self.last_frame, now);
        self.last_frame = Some(now);
        if self.surface.as_ref().map(|surface| surface.size) != Some((width, height)) {
            self.surface = None;
            match self.create_surface(width, height) {
                Ok(surface) => self.surface = Some(surface),
                Err(error) => {
                    crate::log::write(&format!("toast image target failed: {error}"));
                    return None;
                }
            }
        }
        // Refresh the surface before splitting the borrow: this way `surface`
        // and `icons` are two independent field borrows of `self`.
        let Painter {
            surface,
            icons,
            offsets,
            dwrite,
            caption,
            title,
            small,
            wic,
            ..
        } = self;
        let surface = surface.as_ref()?;

        surface.target.BeginDraw();
        surface.target.Clear(Some(&D2D1_COLOR_F {
            r: 0.0,
            g: 0.0,
            b: 0.0,
            a: 0.0,
        }));
        crate::render::draw_toasts(
            dwrite,
            &surface.target,
            caption,
            title,
            small,
            icons,
            wic,
            toasts,
            offsets,
            width as f32,
            height as f32,
            dt,
        );
        if let Err(error) = surface.target.EndDraw(None, None) {
            crate::log::write(&format!("toast image draw failed: {error}"));
            return None;
        }

        let rect = windows::Win32::Graphics::Imaging::WICRect {
            X: 0,
            Y: 0,
            Width: width as i32,
            Height: height as i32,
        };
        let lock = surface.bitmap.Lock(&rect, 1 /* WICBitmapLockRead */).ok()?;
        let stride = lock.GetStride().ok()?;
        let mut buffer_size = 0u32;
        let mut pointer: *mut u8 = std::ptr::null_mut();
        lock.GetDataPointer(&mut buffer_size, &mut pointer).ok()?;
        if pointer.is_null() || buffer_size == 0 {
            return None;
        }
        let needed = (stride as usize).checked_mul(height as usize)?;
        let length = (buffer_size as usize).min(needed);
        let pixels = std::slice::from_raw_parts(pointer, length).to_vec();

        Some(ToastImage {
            width,
            height,
            pixels,
        })
    }

    unsafe fn create_surface(
        &mut self,
        width: u32,
        height: u32,
    ) -> windows::core::Result<Surface> {
        let bitmap = self.wic.CreateBitmap(
            width,
            height,
            &GUID_WICPixelFormat32bppPBGRA,
            WICBitmapCacheOnLoad,
        )?;
        let properties = D2D1_RENDER_TARGET_PROPERTIES {
            r#type: D2D1_RENDER_TARGET_TYPE_DEFAULT,
            pixelFormat: D2D1_PIXEL_FORMAT {
                format: DXGI_FORMAT_B8G8R8A8_UNORM,
                alphaMode: D2D1_ALPHA_MODE_PREMULTIPLIED,
            },
            dpiX: 96.0,
            dpiY: 96.0,
            usage: D2D1_RENDER_TARGET_USAGE_NONE,
            minLevel: Default::default(),
        };
        let target = self.factory.CreateWicBitmapRenderTarget(&bitmap, &properties)?;
        Ok(Surface {
            target,
            bitmap,
            size: (width, height),
        })
    }
}
