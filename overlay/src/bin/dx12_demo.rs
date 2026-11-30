//! A D3D12 test bed for the overlay, without launching a game.
//!
//! It loads the overlay DLL from the folder given on the command line, creates a
//! flip-model D3D12 swap chain the same way a game does, presents for a while
//! and bumps `testSeq` in that folder's `overlay.json` so the watcher shows a
//! test toast. Use it to prove the DX12 path before touching a real title:
//!
//! ```text
//! cargo run --release --bin dx12_demo -- <folder with overlay DLL and overlay.json>
//! ```

use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

use windows::core::{w, Interface, Result};
use windows::Win32::Foundation::{HWND, LPARAM, LRESULT, RECT, WPARAM};
use windows::Win32::Graphics::Direct3D::D3D_FEATURE_LEVEL_11_0;
use windows::Win32::Graphics::Direct3D12::{
    D3D12CreateDevice, ID3D12CommandAllocator, ID3D12CommandList, ID3D12CommandQueue,
    ID3D12DescriptorHeap, ID3D12Device, ID3D12GraphicsCommandList, ID3D12Resource,
    D3D12_COMMAND_LIST_TYPE_DIRECT, D3D12_COMMAND_QUEUE_DESC, D3D12_DESCRIPTOR_HEAP_DESC,
    D3D12_DESCRIPTOR_HEAP_FLAG_NONE, D3D12_DESCRIPTOR_HEAP_TYPE_RTV,
    D3D12_RESOURCE_BARRIER, D3D12_RESOURCE_BARRIER_0, D3D12_RESOURCE_BARRIER_ALL_SUBRESOURCES,
    D3D12_RESOURCE_BARRIER_FLAG_NONE, D3D12_RESOURCE_BARRIER_TYPE_TRANSITION,
    D3D12_RESOURCE_STATE_PRESENT, D3D12_RESOURCE_STATE_RENDER_TARGET,
    D3D12_RESOURCE_STATES, D3D12_RESOURCE_TRANSITION_BARRIER,
};
use windows::Win32::Graphics::Dxgi::Common::{DXGI_ALPHA_MODE_IGNORE, DXGI_FORMAT_B8G8R8A8_UNORM, DXGI_SAMPLE_DESC};
use windows::Win32::Graphics::Dxgi::{
    CreateDXGIFactory2, IDXGIFactory2, IDXGISwapChain1, IDXGISwapChain3, DXGI_CREATE_FACTORY_FLAGS,
    DXGI_SWAP_CHAIN_DESC1, DXGI_SWAP_EFFECT_FLIP_DISCARD, DXGI_USAGE_RENDER_TARGET_OUTPUT,
};
use windows::Win32::System::LibraryLoader::{GetModuleHandleW, LoadLibraryW};
use windows::Win32::UI::WindowsAndMessaging::{
    CreateWindowExW, DefWindowProcW, DispatchMessageW, GetClientRect, PeekMessageW,
    RegisterClassW, ShowWindow, TranslateMessage, CS_HREDRAW, CS_VREDRAW, MSG, PM_REMOVE, SW_SHOW,
    WINDOW_EX_STYLE, WNDCLASSW, WS_OVERLAPPEDWINDOW,
};

const RUN_SECONDS: u64 = 40;
const TOAST_AT: Duration = Duration::from_secs(8);
/// A new toast every few seconds keeps one on screen for any screenshot.
const TOAST_INTERVAL: Duration = Duration::from_secs(6);

fn main() -> Result<()> {
    let dir = std::env::args()
        .nth(1)
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from("."));
    println!("overlay dir: {}", dir.display());

    load_overlay(&dir);
    // The overlay installs its factory hook from its init thread; give it a
    // moment before the swap chain is created, exactly like a game would.
    std::thread::sleep(Duration::from_secs(1));

    unsafe {
        let instance = GetModuleHandleW(None)?;
        let class_name = w!("ShortcutNewsDx12Demo");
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
            w!("Shortcut News DX12 overlay demo"),
            WS_OVERLAPPEDWINDOW,
            0,
            0,
            1024,
            576,
            None,
            None,
            Some(instance.into()),
            None,
        )?;
        let _ = ShowWindow(hwnd, SW_SHOW);

        let mut device: Option<ID3D12Device> = None;
        D3D12CreateDevice(None, D3D_FEATURE_LEVEL_11_0, &mut device)?;
        let device = device.expect("D3D12 device");
        let queue: ID3D12CommandQueue =
            device.CreateCommandQueue(&D3D12_COMMAND_QUEUE_DESC {
                Type: D3D12_COMMAND_LIST_TYPE_DIRECT,
                ..Default::default()
            })?;
        let factory: IDXGIFactory2 = CreateDXGIFactory2(DXGI_CREATE_FACTORY_FLAGS(0))?;

        // A real game sizes its swap chain to the client area; the window frame
        // is not part of it, and a swap chain that is larger than the window
        // hides the bottom of the overlay.
        let mut client = RECT::default();
        GetClientRect(hwnd, &mut client)?;
        let desc = DXGI_SWAP_CHAIN_DESC1 {
            Width: (client.right - client.left) as u32,
            Height: (client.bottom - client.top) as u32,
            Format: DXGI_FORMAT_B8G8R8A8_UNORM,
            SampleDesc: DXGI_SAMPLE_DESC {
                Count: 1,
                Quality: 0,
            },
            BufferUsage: DXGI_USAGE_RENDER_TARGET_OUTPUT,
            BufferCount: 2,
            SwapEffect: DXGI_SWAP_EFFECT_FLIP_DISCARD,
            AlphaMode: DXGI_ALPHA_MODE_IGNORE,
            ..Default::default()
        };
        let swap: IDXGISwapChain1 = factory.CreateSwapChainForHwnd(&queue, hwnd, &desc, None, None)?;
        println!("swapchain created, presenting for {RUN_SECONDS}s");

        // A game always submits a frame before it presents; the overlay draws
        // into the back buffer the queue is about to flip, so the demo has to
        // own and render one too, or it would present undefined memory.
        let allocator: ID3D12CommandAllocator = device.CreateCommandAllocator(D3D12_COMMAND_LIST_TYPE_DIRECT)?;
        let list: ID3D12GraphicsCommandList =
            device.CreateCommandList(0, D3D12_COMMAND_LIST_TYPE_DIRECT, &allocator, None)?;
        let _ = list.Close();
        let rtv_heap: ID3D12DescriptorHeap = device.CreateDescriptorHeap(&D3D12_DESCRIPTOR_HEAP_DESC {
            Type: D3D12_DESCRIPTOR_HEAP_TYPE_RTV,
            NumDescriptors: 1,
            Flags: D3D12_DESCRIPTOR_HEAP_FLAG_NONE,
            NodeMask: 0,
        })?;
        let chain: IDXGISwapChain3 = swap.cast()?;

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
            render_frame(&device, &queue, &allocator, &list, &rtv_heap, &chain)?;
            let _ = swap.Present(1, Default::default());
            std::thread::sleep(Duration::from_millis(16));
        }
        // Keep the device and queue alive until the end of the run.
        let _ = (&device, &queue, &swap, &allocator, &list, &rtv_heap, &chain);
    }
    Ok(())
}

/// Clear the current back buffer to a flat colour and submit it, the way a game
/// renders a frame. The overlay's `Present` hook draws on top of this.
fn render_frame(
    device: &ID3D12Device,
    queue: &ID3D12CommandQueue,
    allocator: &ID3D12CommandAllocator,
    list: &ID3D12GraphicsCommandList,
    rtv_heap: &ID3D12DescriptorHeap,
    chain: &IDXGISwapChain3,
) -> Result<()> {
    unsafe {
        let buffer: ID3D12Resource = chain.GetBuffer(chain.GetCurrentBackBufferIndex())?;
        allocator.Reset()?;
        list.Reset(allocator, None)?;
        let mut to_render = transition(&buffer, D3D12_RESOURCE_STATE_PRESENT, D3D12_RESOURCE_STATE_RENDER_TARGET);
        list.ResourceBarrier(std::slice::from_ref(&to_render));
        release(&mut to_render);

        let rtv = rtv_heap.GetCPUDescriptorHandleForHeapStart();
        device.CreateRenderTargetView(&buffer, None, rtv);
        list.OMSetRenderTargets(1, Some(&rtv), false, None);
        list.ClearRenderTargetView(rtv, &[0.06, 0.07, 0.10, 1.0], None);

        let mut to_present = transition(&buffer, D3D12_RESOURCE_STATE_RENDER_TARGET, D3D12_RESOURCE_STATE_PRESENT);
        list.ResourceBarrier(std::slice::from_ref(&to_present));
        release(&mut to_present);
        list.Close()?;
        queue.ExecuteCommandLists(&[Some(list.cast::<ID3D12CommandList>()?)]);
    }
    Ok(())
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

/// windows-rs hides the resource pointer of a barrier in a `ManuallyDrop`.
fn release(barrier: &mut D3D12_RESOURCE_BARRIER) {
    unsafe {
        let mut inner = std::mem::ManuallyDrop::take(&mut barrier.Anonymous.Transition);
        std::mem::ManuallyDrop::drop(&mut inner.pResource);
    }
}

fn load_overlay(dir: &Path) {
    let dll = dir.join("shortcut_news_overlay.dll");
    let wide: Vec<u16> = dll
        .as_os_str()
        .to_string_lossy()
        .encode_utf16()
        .chain(std::iter::once(0))
        .collect();
    let handle = unsafe { LoadLibraryW(windows::core::PCWSTR(wide.as_ptr())) };
    match handle {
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

extern "system" fn wndproc(window: HWND, message: u32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
    unsafe { DefWindowProcW(window, message, wparam, lparam) }
}
