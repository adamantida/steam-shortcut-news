//! Helpers the two demo binaries share.
//!
//! The bins cannot link the overlay library (`crate-type = ["cdylib"]`), so the
//! shared code is a source module both include, not a dependency.

#![allow(dead_code)]

use std::path::Path;

use windows::core::PCWSTR;
use windows::Win32::Foundation::{HWND, LPARAM, LRESULT, WPARAM};
use windows::Win32::Graphics::Direct3D12::{
    ID3D12Resource, D3D12_RESOURCE_BARRIER, D3D12_RESOURCE_BARRIER_0,
    D3D12_RESOURCE_BARRIER_ALL_SUBRESOURCES, D3D12_RESOURCE_BARRIER_FLAG_NONE,
    D3D12_RESOURCE_BARRIER_TYPE_TRANSITION, D3D12_RESOURCE_STATES,
    D3D12_RESOURCE_TRANSITION_BARRIER,
};
use windows::Win32::System::LibraryLoader::LoadLibraryW;
use windows::Win32::UI::WindowsAndMessaging::DefWindowProcW;

/// Load `shortcut_news_overlay.dll` from the demo folder.
pub fn load_overlay(dir: &Path) {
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

/// Bump `testSeq` in `<dir>\\overlay.json` so the watcher shows a toast.
pub fn bump_test_seq(dir: &Path) {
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

/// A demo window ignores every message: the swap chain only needs an HWND.
pub extern "system" fn wndproc(
    hwnd: HWND,
    message: u32,
    wparam: WPARAM,
    lparam: LPARAM,
) -> LRESULT {
    unsafe { DefWindowProcW(hwnd, message, wparam, lparam) }
}

/// Transition barrier for a resource, with the resource pointer kept in a
/// `ManuallyDrop` because windows-rs stores it there.
pub fn transition(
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

/// Release the resource pointer of a barrier built by `transition`.
pub fn release(barrier: &mut D3D12_RESOURCE_BARRIER) {
    unsafe {
        let mut inner = std::mem::ManuallyDrop::take(&mut barrier.Anonymous.Transition);
        std::mem::ManuallyDrop::drop(&mut inner.pResource);
    }
}
