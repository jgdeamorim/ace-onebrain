mod commands;
mod ace_client;
mod identity;
mod watcher;
mod orient;
mod infra;

use tauri::Manager;
use tauri_plugin_deep_link::DeepLinkExt;
use std::sync::{Arc, Mutex};
use std::thread;
const BRIDGE_PORT: u16 = 14200;
const BRIDGE_ENV: &str = "ONEBRAIN_DEBUG";

/// Shared state for bridge results
static BRIDGE_RESULT: std::sync::LazyLock<Mutex<Option<String>>> =
    std::sync::LazyLock::new(|| Mutex::new(None));

/// Auth token for debug bridge — generated at startup, logged to console
static BRIDGE_TOKEN: std::sync::LazyLock<String> =
    std::sync::LazyLock::new(|| format!("ob-{:x}", std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH).unwrap_or_default().as_nanos() % 0xFFFFFFFF));

#[tauri::command]
fn __bridge_callback(result: String) {
    if let Ok(mut lock) = BRIDGE_RESULT.lock() {
        *lock = Some(result);
    }
}

fn start_debug_bridge(app_handle: tauri::AppHandle) {
    // Only start if ONEBRAIN_DEBUG=1
    if std::env::var(BRIDGE_ENV).unwrap_or_default() != "1" {
        log::info!("Debug bridge disabled (set {}=1 to enable)", BRIDGE_ENV);
        return;
    }

    let server = match tiny_http::Server::http(format!("127.0.0.1:{}", BRIDGE_PORT)) {
        Ok(s) => Arc::new(s),
        Err(e) => {
            log::error!("Debug bridge failed to start on port {}: {}", BRIDGE_PORT, e);
            return;
        }
    };

    let token = BRIDGE_TOKEN.clone();
    log::info!("Debug bridge on http://127.0.0.1:{} token={}", BRIDGE_PORT, token);
    // Write token to file for CLI access
    let _ = std::fs::write("/tmp/ob-bridge-token", &token);

    for _ in 0..4 {
        let srv = server.clone();
        let handle = app_handle.clone();
        let auth_token = token.clone();
        thread::spawn(move || {
            loop {
                let mut request = match srv.recv() {
                    Ok(r) => r,
                    Err(_) => break,
                };
                let path = request.url().split('?').next().unwrap_or("/").to_string();
                let method = request.method().as_str().to_uppercase();

                // Auth check — skip for /__result (internal) and /health
                if path != "/__result" && path != "/health" {
                    let expected = format!("Bearer {}", auth_token);
                    let auth_ok = request.headers().iter().any(|h| {
                        h.field.as_str() == "Authorization" && h.value.as_str() == expected
                    });
                    if !auth_ok {
                        let _ = request.respond(err_json("unauthorized — send Authorization: Bearer <token>"));
                        continue;
                    }
                }

                let response = match (method.as_str(), path.as_str()) {
                    ("GET", "/health") => {
                        ok_json(r#"{"status":"ok","bridge":"onebrain-debug","port":14200}"#)
                    }

                    ("GET", "/info") => {
                        if let Some(window) = handle.get_webview_window("main") {
                            let title = window.title().unwrap_or_default();
                            let url = window.url().map(|u| u.to_string()).unwrap_or_default();
                            let size = window.inner_size().unwrap_or_default();
                            let pos = window.outer_position().unwrap_or_default();
                            let info = serde_json::json!({
                                "title": title, "url": url,
                                "width": size.width, "height": size.height,
                                "x": pos.x, "y": pos.y
                            });
                            ok_json(&info.to_string())
                        } else {
                            err_json("window not found")
                        }
                    }

                    ("GET", "/dom") => {
                        run_eval(&handle, "return document.documentElement.outerHTML")
                    }

                    ("GET", "/console") => {
                        run_eval(&handle, "return JSON.stringify(window.__ob_console_logs || [])")
                    }

                    ("POST", "/__result") => {
                        let mut body = String::new();
                        let _ = request.as_reader().read_to_string(&mut body);
                        if let Ok(mut lock) = BRIDGE_RESULT.lock() {
                            *lock = Some(body);
                        }
                        ok_json(r#"{"ok":true}"#)
                    }

                    ("POST", "/eval") => {
                        let mut body = String::new();
                        if request.as_reader().read_to_string(&mut body).is_ok() && !body.is_empty() {
                            run_eval(&handle, &body)
                        } else {
                            err_json("empty body — send JS code to evaluate")
                        }
                    }

                    _ => {
                        ok_json(r#"{"endpoints":["GET /health","GET /info","GET /dom","GET /console","POST /eval"]}"#)
                    }
                };

                let _ = request.respond(response);
            }
        });
    }
}

fn run_eval(handle: &tauri::AppHandle, js: &str) -> tiny_http::Response<std::io::Cursor<Vec<u8>>> {
    if let Some(window) = handle.get_webview_window("main") {
        // Clear previous result
        if let Ok(mut lock) = BRIDGE_RESULT.lock() {
            *lock = None;
        }

        // JS executes and POSTs result back via sync XHR (bypasses CSP mixed-content)
        let js_eval = format!(
            r#"
            (async function() {{
                function __send(data) {{
                    try {{
                        var x = new XMLHttpRequest();
                        x.open('POST', 'http://127.0.0.1:{port}/__result', false);
                        x.setRequestHeader('Content-Type', 'text/plain');
                        x.send(data);
                    }} catch(e) {{ /* CSP block — try alternative */ }}
                }}
                try {{
                    let __r = (function() {{ {js} }})();
                    if (__r instanceof Promise) __r = await __r;
                    let __s = (typeof __r === 'string') ? __r : JSON.stringify(__r);
                    __send(__s);
                }} catch(e) {{
                    __send(JSON.stringify({{error: e.message}}));
                }}
            }})();
            "#,
            port = BRIDGE_PORT
        );

        let _ = window.eval(&js_eval);

        // Poll for result (set by __result handler in the HTTP server)
        for _ in 0..40 {
            std::thread::sleep(std::time::Duration::from_millis(50));
            if let Ok(mut lock) = BRIDGE_RESULT.lock() {
                if let Some(ref result) = *lock {
                    let r = result.clone();
                    *lock = None;
                    return ok_json(&r);
                }
            }
        }

        err_json("eval timeout (2s)")
    } else {
        err_json("window not found")
    }
}

fn ok_json(body: &str) -> tiny_http::Response<std::io::Cursor<Vec<u8>>> {
    let data = body.as_bytes().to_vec();
    tiny_http::Response::from_data(data)
        .with_header("Content-Type: application/json".parse::<tiny_http::Header>().unwrap())
}

fn err_json(msg: &str) -> tiny_http::Response<std::io::Cursor<Vec<u8>>> {
    let body = serde_json::json!({"error": msg}).to_string();
    ok_json(&body)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_deep_link::init())
        .plugin(
            tauri_plugin_log::Builder::default()
                .level(log::LevelFilter::Info)
                .build(),
        )
        .invoke_handler(tauri::generate_handler![
            __bridge_callback,
            commands::list_dir,
            commands::read_file,
            commands::write_file,
            commands::delete_file,
            commands::file_exists,
            commands::file_stat,
            commands::git_status,
            commands::git_diff,
            commands::git_log,
            commands::git_current_branch,
            commands::git_commit,
            commands::git_branches,
            commands::get_platform,
            commands::get_home_dir,
            ace_client::ace_health,
            ace_client::ace_dashboard,
            ace_client::ace_usage,
            ace_client::ace_chat,
            ace_client::ace_openai,
            ace_client::ace_governance_get,
            ace_client::ace_governance_update,
            ace_client::ace_governance_review_elevation,
            ace_client::ace_governance_lockdown,
            ace_client::ace_logs,
            ace_client::ace_containers,
            ace_client::ace_restart_container,
            identity::start_claude_auth,
            identity::exchange_claude_token,
            orient::ooda_orient,
            infra::infra_status,
        ])
        .setup(|app| {
            start_debug_bridge(app.handle().clone());

            // Listen to deep links (Claude OAuth callback)
            app.handle().deep_link().on_open_url(|event| {
                for url in event.urls() {
                    println!("OneBrain Deep Link: {}", url);
                }
            });

            // Start OODA Observation Sensor (Watcher)
            let home = std::env::var("HOME").unwrap_or_else(|_| ".".to_string());
            let _ = watcher::start_watcher(app.handle().clone(), home);

            if let Some(window) = app.get_webview_window("main") {
                window.open_devtools();
                // Inject console capture
                let _ = window.eval(r#"
                    (function() {
                        window.__ob_console_logs = [];
                        const MAX = 200;
                        const orig = { log: console.log, warn: console.warn, error: console.error };
                        ['log', 'warn', 'error'].forEach(level => {
                            console[level] = function(...args) {
                                window.__ob_console_logs.push({
                                    level,
                                    time: new Date().toISOString(),
                                    msg: args.map(a => typeof a === 'object' ? JSON.stringify(a) : String(a)).join(' ')
                                });
                                if (window.__ob_console_logs.length > MAX) {
                                    window.__ob_console_logs = window.__ob_console_logs.slice(-MAX);
                                }
                                orig[level].apply(console, args);
                            };
                        });
                    })();
                "#);
            }

            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
