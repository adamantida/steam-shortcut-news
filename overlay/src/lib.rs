#![allow(non_snake_case, clippy::missing_safety_doc)]

mod hook;
mod log;
mod render;
mod state;
mod watch;

use std::ffi::c_void;
use windows::Win32::System::Com::{CoInitializeEx, COINIT_MULTITHREADED};
use windows::Win32::System::LibraryLoader::GetModuleFileNameW;
use windows::Win32::Foundation::HMODULE;

#[no_mangle]
pub extern "system" fn DllMain(instance: isize, reason: u32, _reserved: *mut c_void) -> i32 {
    const DLL_PROCESS_ATTACH: u32 = 1;
    if reason == DLL_PROCESS_ATTACH {
        let instance = instance as usize;
        let _ = std::thread::Builder::new()
            .name("shortcut-news-overlay-init".into())
            .spawn(move || init(instance as *mut c_void));
    }
    1
}

fn init(instance: *mut c_void) {
    let dir = module_dir(instance);
    if let Some(dir) = &dir {
        log::init(dir.join("overlay.log"));
        log::write(&format!("init: module dir {}", dir.display()));
    }

    unsafe {
        let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
    }

    state::load_config(dir.as_deref());
    if let Err(error) = unsafe { hook::install() } {
        log::write(&format!("hook install failed: {error}"));
        return;
    }
    log::write("present hook installed");

    watch::start(dir);
}

fn module_dir(instance: *mut c_void) -> Option<std::path::PathBuf> {
    let mut buffer = vec![0u16; 32768];
    let len = unsafe { GetModuleFileNameW(Some(HMODULE(instance)), &mut buffer) } as usize;
    if len == 0 {
        return None;
    }
    let path = String::from_utf16_lossy(&buffer[..len]);
    std::path::Path::new(&path).parent().map(|p| p.to_path_buf())
}
