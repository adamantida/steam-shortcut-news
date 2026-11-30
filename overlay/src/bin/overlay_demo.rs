//! A D3D11 test bed for the overlay, without launching a game.
//!
//! It loads the overlay DLL from the folder given on the command line, creates
//! a DISCARD swap chain the way an older D3D11 title does, and bumps `testSeq`
//! in that folder's `overlay.json` once the watcher is running so a test toast
//! appears:
//!
//! ```text
//! cargo run --release --bin overlay_demo -- <folder with overlay DLL and overlay.json>
//! ```

#![allow(non_snake_case)]

use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

use windows::core::BOOL;
use windows::core::{w, PCWSTR};
use windows::Win32::Foundation::{HWND, LPARAM, LRESULT, WPARAM};
use windows::Win32::Graphics::Direct3D::D3D_DRIVER_TYPE_HARDWARE;
use windows::Win32::Graphics::Direct3D11::{
    D3D11CreateDeviceAndSwapChain, D3D11_CREATE_DEVICE_BGRA_SUPPORT, D3D11_SDK_VERSION,
    ID3D11Device, ID3D11DeviceContext, ID3D11RenderTargetView, ID3D11Texture2D,
};
use windows::Win32::Graphics::Dxgi::Common::{
    DXGI_FORMAT_B8G8R8A8_UNORM, DXGI_MODE_DESC, DXGI_SAMPLE_DESC,
};
use windows::Win32::Graphics::Dxgi::{
    IDXGIAdapter, IDXGISwapChain, DXGI_PRESENT, DXGI_SWAP_CHAIN_DESC, DXGI_SWAP_EFFECT_DISCARD,
    DXGI_USAGE_RENDER_TARGET_OUTPUT,
};
use windows::Win32::System::LibraryLoader::{GetModuleHandleW, LoadLibraryW};
use windows::Win32::UI::WindowsAndMessaging::{
    CreateWindowExW, DefWindowProcW, DispatchMessageW, PeekMessageW, RegisterClassW, ShowWindow,
    TranslateMessage, CS_HREDRAW, CS_VREDRAW, MSG, PM_REMOVE, SW_SHOW, WINDOW_EX_STYLE, WNDCLASSW,
    WS_OVERLAPPEDWINDOW,
};

const RUN_SECONDS: u64 = 40;
/// The overlay waits five seconds for a factory swap chain before it falls back
/// to the dummy device, so the toast request has to come after that.
const TOAST_AT: Duration = Duration::from_secs(12);
/// A new toast every few seconds keeps one on screen for any screenshot.
const TOAST_INTERVAL: Duration = Duration::from_secs(6);

fn main() -> windows::core::Result<()> {
    let dir = std::env::args()
        .nth(1)
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from("."));
    println!("overlay dir: {}", dir.display());
    load_overlay(&dir);
    std::thread::sleep(Duration::from_secs(1));

    unsafe {
        let instance = GetModuleHandleW(None)?;
        let class_name = w!("ShortcutNewsOverlayDemo");
        let class = WNDCLASSW {
            style: CS_HREDRAW | CS_VREDRAW,
            lpfnWndProc: Some(wndproc),
            hInstance: instance.into(),
            lpszClassName: class_name,
            ..Default::default()
        };
        RegisterClassW(&class);

        let hwnd = CreateWindowExW(
            WINDOW_EX_STYLE(0),
            class_name,
            w!("Shortcut News overlay demo"),
            WS_OVERLAPPEDWINDOW,
            80,
            80,
            900,
            600,
            None,
            None,
            Some(instance.into()),
            None,
        )?;
        let _ = ShowWindow(hwnd, SW_SHOW);

        let desc = DXGI_SWAP_CHAIN_DESC {
            BufferDesc: DXGI_MODE_DESC {
                Width: 900,
                Height: 600,
                Format: DXGI_FORMAT_B8G8R8A8_UNORM,
                ..Default::default()
            },
            SampleDesc: DXGI_SAMPLE_DESC {
                Count: 1,
                Quality: 0,
            },
            BufferUsage: DXGI_USAGE_RENDER_TARGET_OUTPUT,
            BufferCount: 2,
            OutputWindow: hwnd,
            Windowed: BOOL(1),
            SwapEffect: DXGI_SWAP_EFFECT_DISCARD,
            Flags: 0,
        };

        let mut swap: Option<IDXGISwapChain> = None;
        let mut device: Option<ID3D11Device> = None;
        let mut context: Option<ID3D11DeviceContext> = None;
        D3D11CreateDeviceAndSwapChain(
            None::<&IDXGIAdapter>,
            D3D_DRIVER_TYPE_HARDWARE,
            Default::default(),
            D3D11_CREATE_DEVICE_BGRA_SUPPORT,
            None,
            D3D11_SDK_VERSION,
            Some(&desc),
            Some(&mut swap),
            Some(&mut device),
            None,
            Some(&mut context),
        )?;
        let swap = swap.expect("swap chain");
        let device = device.expect("device");
        let context = context.expect("context");

        let backbuffer: ID3D11Texture2D = swap.GetBuffer(0)?;
        let mut target: Option<ID3D11RenderTargetView> = None;
        device.CreateRenderTargetView(&backbuffer, None, Some(&mut target))?;
        let target = target.expect("render target");

        println!("swapchain created, presenting for {RUN_SECONDS}s");
        let started = Instant::now();
        let mut next_toast = TOAST_AT;
        let mut message = MSG::default();
        while started.elapsed() < Duration::from_secs(RUN_SECONDS) {
            while PeekMessageW(&mut message, None, 0, 0, PM_REMOVE).as_bool() {
                let _ = TranslateMessage(&message);
                DispatchMessageW(&message);
            }
            if started.elapsed() >= next_toast {
                next_toast += TOAST_INTERVAL;
                bump_test_seq(&dir);
                println!("test toast requested");
            }
            let color = [0.045f32, 0.052, 0.065, 1.0];
            context.ClearRenderTargetView(&target, &color);
            let _ = swap.Present(1, DXGI_PRESENT(0));
            std::thread::sleep(Duration::from_millis(16));
        }
        let _ = (&device, &context);
    }
    Ok(())
}

fn load_overlay(dir: &Path) {
    let dll = dir.join("shortcut_news_overlay.dll");
    let wide: Vec<u16> = dll
        .as_os_str()
        .to_string_lossy()
        .encode_utf16()
        .chain(std::iter::once(0))
        .collect();
    match unsafe { LoadLibraryW(PCWSTR(wide.as_ptr())) } {
        Ok(_) => println!("overlay loaded from {}", dll.display()),
        Err(error) => println!("overlay load failed: {error}"),
    }
}

fn bump_test_seq(dir: &Path) {
    let path = dir.join("overlay.json");
    let Ok(text) = std::fs::read_to_string(&path) else {
        println!("no overlay.json in {}", dir.display());
        return;
    };
    let Ok(mut value) = serde_json::from_str::<serde_json::Value>(&text) else {
        println!("overlay.json is not valid JSON");
        return;
    };
    let next = value.get("testSeq").and_then(|seq| seq.as_u64()).unwrap_or(0) + 1;
    value["testSeq"] = serde_json::Value::from(next);
    if let Ok(body) = serde_json::to_string_pretty(&value) {
        if let Err(error) = std::fs::write(&path, body) {
            println!("could not bump testSeq: {error}");
        }
    }
}

extern "system" fn wndproc(hwnd: HWND, message: u32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
    unsafe { DefWindowProcW(hwnd, message, wparam, lparam) }
}
