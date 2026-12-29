// No console window on Windows in release builds.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod editor;
mod menu;
mod secret;
mod tray;

fn main() {
    // An AppImage always starts this program, so `<file>.AppImage mcp` of an AI tool is passed on to the sidecar next to it.
    #[cfg(target_os = "linux")]
    if std::env::args_os().nth(1).is_some_and(|a| a == "mcp") {
        use std::os::unix::process::CommandExt;
        let sidecar = std::env::current_exe().expect("path of Nightdog").with_file_name("nightdog");
        let mut mcp = std::process::Command::new(sidecar);
        mcp.args(std::env::args_os().skip(1));
        if let Some(folder) = std::env::var_os("OWD") {
            mcp.current_dir(folder); // where the tool started it; the AppImage has moved to its own folder
        }
        panic!("nightdog mcp: {}", mcp.exec()); // only returns when it failed
    }
    tauri::Builder::default()
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .setup(|_app| {
            #[cfg(target_os = "macos")]
            {
                menu::mac::install(_app.handle())?;
                tray::mac::install(_app.handle())?;
            }
            Ok(())
        })
        // macOS keeps an app running when its window closes: the window hides, so the menu bar item stays fed.
        .on_window_event(|_window, _event| {
            #[cfg(target_os = "macos")]
            if let ("main", tauri::WindowEvent::CloseRequested { api, .. }) = (_window.label(), _event) {
                api.prevent_close();
                let _ = _window.hide();
            }
        })
        .invoke_handler(tauri::generate_handler![editor::open_in_editor, editor::open_url, editor::open_claude, menu::menu_state, secret::secret_get, secret::secret_set, secret::secret_delete, tray::tray_state, tray::tray_snapshot, tray::tray_hide, tray::tray_open, tray::tray_size])
        .build(tauri::generate_context!())
        .expect("error while running Nightdog")
        .run(|_app, _event| {
            // A click on the Dock icon shows the hidden window again.
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Reopen { .. } = _event {
                tray::mac::open(_app, None);
            }
        });
}
