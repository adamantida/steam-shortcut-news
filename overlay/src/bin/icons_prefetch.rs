//! Fill the overlay's icon cache without launching a game.
//!
//! The in-game overlay already downloads `icons.json` itself, but the game
//! process can be blocked by its own firewall and the player should not have to
//! start a title just to make the toast art appear. The plugin runs this helper
//! from the Steam/plugin process after it writes the manifest:
//!
//! ```text
//! icons_prefetch.exe --module-dir <game>\steam_settings\load_dlls
//! ```

use std::path::PathBuf;

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let mut dir: Option<PathBuf> = None;
    let mut index = 0;
    while index < args.len() {
        if args[index] == "--module-dir" && index + 1 < args.len() {
            dir = Some(PathBuf::from(&args[index + 1]));
            index += 2;
        } else {
            index += 1;
        }
    }
    let Some(dir) = dir else {
        eprintln!("usage: icons_prefetch --module-dir <steam_settings\\load_dlls>");
        std::process::exit(2);
    };
    let (manifest, cached, downloaded, failed) = shortcut_news_overlay::prefetch_icons_in(&dir);
    println!("icons: manifest={manifest} cached={cached} downloaded={downloaded} failed={failed}");
}
