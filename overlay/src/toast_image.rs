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
    DWRITE_FACTORY_TYPE_SHARED, DWriteCreateFactory, IDWriteFactory,
};
use windows::Win32::Graphics::Dxgi::Common::DXGI_FORMAT_B8G8R8A8_UNORM;
use windows::Win32::Graphics::Imaging::{
    CLSID_WICImagingFactory, GUID_WICPixelFormat32bppPBGRA, IWICImagingFactory, WICBitmapCacheOnLoad,
};
use windows::Win32::System::Com::{CoCreateInstance, CLSCTX_INPROC_SERVER};

use crate::render::{draw_toasts, frame_delta, LruCache, ToastText, ICON_CACHE_CAP};
use crate::state;

/// One finished frame of the toast layer.
pub struct ToastImage {
    pub width: u32,
    pub height: u32,
    /// BGRA, premultiplied alpha, `width * height * 4` bytes.
    pub pixels: Vec<u8>,
}

/// A full frame is 14.7 MB at 2560x1440, so the buffer is recycled instead of
/// allocated per present: `Drop` returns it here and the next frame reuses it.
static PIXEL_POOL: Mutex<Vec<Vec<u8>>> = Mutex::new(Vec::new());
const PIXEL_POOL_SIZE: usize = 2;

impl Drop for ToastImage {
    fn drop(&mut self) {
        let pixels = std::mem::take(&mut self.pixels);
        if pixels.capacity() == 0 {
            return;
        }
        let mut pool = match PIXEL_POOL.lock() {
            Ok(guard) => guard,
            Err(poisoned) => poisoned.into_inner(),
        };
        if pool.len() < PIXEL_POOL_SIZE {
            pool.push(pixels);
        }
    }
}

fn take_pixel_buffer() -> Vec<u8> {
    let mut pool = match PIXEL_POOL.lock() {
        Ok(guard) => guard,
        Err(poisoned) => poisoned.into_inner(),
    };
    pool.pop().unwrap_or_default()
}

/// Copy one frame into the reused buffer in a single pass.
fn prepare(buffer: &mut Vec<u8>, pixels: &[u8]) {
    buffer.clear();
    buffer.extend_from_slice(pixels);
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
    /// The three DirectWrite formats and the laid-out toast text.
    text: ToastText,
    /// Decoded achievement icons, keyed by path. It has to outlive a single
    /// frame: a present must never redraw by re-decoding a PNG from disk.
    icons: LruCache<PathBuf, ID2D1Bitmap>,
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
        let text = ToastText::new(&dwrite)?;
        Ok(Self {
            factory,
            dwrite,
            wic,
            text,
            icons: LruCache::new(ICON_CACHE_CAP),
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
        let dt = frame_delta(self.last_frame, now);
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
        // Refresh the surface before splitting the borrow: this way `surface`,
        // `icons` and `text` are independent field borrows of `self`.
        let Painter {
            surface,
            icons,
            text,
            offsets,
            dwrite,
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
        draw_toasts(
            dwrite,
            &surface.target,
            text,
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
        let mut pixels = take_pixel_buffer();
        prepare(&mut pixels, std::slice::from_raw_parts(pointer, length));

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

#[cfg(test)]
mod tests {
    use super::prepare;

    #[test]
    fn the_pixel_buffer_is_reused_between_frames() {
        let mut buffer = Vec::new();
        prepare(&mut buffer, &[1u8; 128]);
        let capacity = buffer.capacity();
        assert_eq!(buffer.len(), 128);
        prepare(&mut buffer, &[2u8; 128]);
        assert_eq!(
            buffer.capacity(),
            capacity,
            "the same size must not allocate again"
        );
        assert_eq!(buffer.len(), 128);
        assert!(buffer.iter().all(|byte| *byte == 2));
        prepare(&mut buffer, &[3u8; 32]);
        assert_eq!(buffer.len(), 32, "a shorter frame truncates");
        assert_eq!(buffer.capacity(), capacity);
    }
}
