use notify::{RecursiveMode, Watcher, Config, EventKind};
use std::path::Path;
use tauri::{AppHandle, Emitter};
use serde::Serialize;

#[derive(Serialize, Clone)]
pub struct FsEvent {
    pub paths: Vec<String>,
    pub kind: String,
}

pub fn start_watcher(app_handle: AppHandle, path: String) -> Result<(), String> {
    let handle = app_handle.clone();
    let (tx, rx) = std::sync::mpsc::channel();

    let mut watcher = notify::RecommendedWatcher::new(tx, Config::default())
        .map_err(|e| format!("Failed to create watcher: {}", e))?;

    watcher.watch(Path::new(&path), RecursiveMode::Recursive)
        .map_err(|e| format!("Failed to watch path: {}", e))?;

    std::thread::spawn(move || {
        let _watcher = watcher; // keep alive
        for res in rx {
            match res {
                Ok(event) => {
                    let kind = match event.kind {
                        EventKind::Create(_) => "create",
                        EventKind::Modify(_) => "modify",
                        EventKind::Remove(_) => "remove",
                        _ => "other",
                    };
                    let fs_event = FsEvent {
                        paths: event.paths.iter()
                            .map(|p| p.to_string_lossy().to_string())
                            .collect(),
                        kind: kind.to_string(),
                    };
                    let _ = handle.emit("observation:fs:changed", fs_event);
                },
                Err(e) => log::error!("Watch error: {:?}", e),
            }
        }
    });

    Ok(())
}
