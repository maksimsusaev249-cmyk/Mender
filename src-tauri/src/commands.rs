use crate::state::{
    is_safe_external_url, normalize_remote_origin, read_kv_backup, sanitize_filename, save_config,
    write_kv_backup, AppState, CallState, DEFAULT_REMOTE_ORIGIN,
};
use base64::engine::general_purpose::STANDARD as BASE64_STANDARD;
use base64::Engine as _;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::fs;
use std::sync::atomic::Ordering;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Manager, State, WebviewWindow};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_notification::NotificationExt;
use tauri_plugin_opener::OpenerExt;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppInfoResponse {
    pub version: String,
    pub name: String,
    pub platform: String,
    pub arch: String,
    pub user_data_path: String,
    pub is_packaged: bool,
    pub remote_origin: String,
    pub runtime: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DesktopNetworkCheckResult {
    pub online: bool,
    pub server_reachable: bool,
    pub remote_origin: String,
    pub latency_ms: Option<u64>,
    pub status_code: Option<u16>,
    pub custom_auth_configured: Option<bool>,
    pub firebase_project_id: Option<String>,
    pub firestore_database_id: Option<String>,
    pub error: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NetworkProfilePayload {
    pub proxy_rules: Option<String>,
    pub dns_server: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NetworkProfileResult {
    pub ok: bool,
    pub proxy_rules: Option<String>,
    pub dns_server: Option<String>,
    pub error: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NotificationPayload {
    pub title: Option<String>,
    pub body: Option<String>,
    pub chat_id: Option<String>,
    pub silent: Option<bool>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveMediaPayload {
    pub filename: Option<String>,
    pub bytes: Option<Vec<u8>>,
    pub data_url: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveMediaResult {
    pub saved: bool,
    pub file_path: Option<String>,
    pub error: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CallStatePayload {
    pub active: Option<bool>,
    pub call_id: Option<String>,
    pub peer_name: Option<String>,
    pub call_type: Option<String>,
    pub status: Option<String>,
    pub status_text: Option<String>,
    pub is_audio_muted: Option<bool>,
    pub is_video_muted: Option<bool>,
    pub is_speaker_on: Option<bool>,
    pub is_screen_sharing: Option<bool>,
    pub started_at_ms: Option<i64>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct HealthJson {
    custom_auth_configured: Option<bool>,
    firebase_project_id: Option<String>,
    firestore_database_id: Option<String>,
}

async fn probe_remote_network(origin: &str, proxy_rules: Option<&str>) -> DesktopNetworkCheckResult {
    let target = format!("{}/api/health", origin.trim_end_matches('/'));
    let mut builder = reqwest::Client::builder().timeout(Duration::from_secs(7));

    if let Some(proxy_raw) = proxy_rules.map(str::trim).filter(|s| !s.is_empty()) {
        if let Ok(proxy) = reqwest::Proxy::all(proxy_raw) {
            builder = builder.proxy(proxy);
        }
    }

    let client = match builder.build() {
        Ok(c) => c,
        Err(err) => {
            return DesktopNetworkCheckResult {
                online: false,
                server_reachable: false,
                remote_origin: origin.to_string(),
                latency_ms: None,
                status_code: None,
                custom_auth_configured: None,
                firebase_project_id: None,
                firestore_database_id: None,
                error: Some(err.to_string()),
            };
        }
    };

    let started = Instant::now();
    match client.get(&target).send().await {
        Ok(resp) => {
            let latency_ms = started.elapsed().as_millis() as u64;
            let status_code = resp.status().as_u16();
            let ok = resp.status().is_success();
            let health = resp.json::<HealthJson>().await.ok();

            DesktopNetworkCheckResult {
                online: true,
                server_reachable: ok,
                remote_origin: origin.to_string(),
                latency_ms: Some(latency_ms),
                status_code: Some(status_code),
                custom_auth_configured: health.as_ref().and_then(|h| h.custom_auth_configured),
                firebase_project_id: health.as_ref().and_then(|h| h.firebase_project_id.clone()),
                firestore_database_id: health.as_ref().and_then(|h| h.firestore_database_id.clone()),
                error: if ok {
                    None
                } else {
                    Some(format!("HTTP {status_code}"))
                },
            }
        }
        Err(err) => DesktopNetworkCheckResult {
            online: false,
            server_reachable: false,
            remote_origin: origin.to_string(),
            latency_ms: Some(started.elapsed().as_millis() as u64),
            status_code: None,
            custom_auth_configured: None,
            firebase_project_id: None,
            firestore_database_id: None,
            error: Some(err.to_string()),
        },
    }
}

#[tauri::command]
pub fn get_app_info(app: AppHandle, state: State<'_, AppState>) -> AppInfoResponse {
    let pkg = app.package_info();
    let remote_origin = state
        .config
        .lock()
        .map(|c| c.remote_origin.clone())
        .unwrap_or_else(|_| DEFAULT_REMOTE_ORIGIN.to_string());

    AppInfoResponse {
        version: pkg.version.to_string(),
        name: pkg.name.clone(),
        platform: std::env::consts::OS.to_string(),
        arch: std::env::consts::ARCH.to_string(),
        user_data_path: state.data_dir.to_string_lossy().to_string(),
        is_packaged: !cfg!(debug_assertions),
        remote_origin,
        runtime: "tauri-rust".to_string(),
    }
}

#[tauri::command]
pub fn get_remote_origin(state: State<'_, AppState>) -> String {
    state
        .config
        .lock()
        .map(|c| c.remote_origin.clone())
        .unwrap_or_else(|_| DEFAULT_REMOTE_ORIGIN.to_string())
}

#[tauri::command]
pub async fn set_remote_origin(
    state: State<'_, AppState>,
    origin: String,
) -> Result<DesktopNetworkCheckResult, String> {
    let normalized =
        normalize_remote_origin(&origin).ok_or_else(|| "Некорректный адрес сервера".to_string())?;
    let proxy = {
        let mut cfg = state.config.lock().map_err(|_| "State poisoned".to_string())?;
        cfg.remote_origin = normalized.clone();
        let _ = save_config(&state.data_dir, &cfg);
        cfg.proxy_rules.clone()
    };
    Ok(probe_remote_network(&normalized, proxy.as_deref()).await)
}

#[tauri::command]
pub async fn check_network(state: State<'_, AppState>) -> Result<DesktopNetworkCheckResult, String> {
    let (origin, proxy) = {
        let cfg = state.config.lock().map_err(|_| "State poisoned".to_string())?;
        (cfg.remote_origin.clone(), cfg.proxy_rules.clone())
    };
    Ok(probe_remote_network(&origin, proxy.as_deref()).await)
}

#[tauri::command]
pub fn apply_network_profile(
    state: State<'_, AppState>,
    payload: NetworkProfilePayload,
) -> NetworkProfileResult {
    let clean_proxy = payload
        .proxy_rules
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
    let clean_dns = payload
        .dns_server
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());

    let mut cfg = match state.config.lock() {
        Ok(c) => c,
        Err(_) => {
            return NetworkProfileResult {
                ok: false,
                proxy_rules: None,
                dns_server: None,
                error: Some("State poisoned".to_string()),
            };
        }
    };

    cfg.proxy_rules = clean_proxy.clone();
    cfg.dns_server = clean_dns.clone();

    match save_config(&state.data_dir, &cfg) {
        Ok(()) => NetworkProfileResult {
            ok: true,
            proxy_rules: clean_proxy,
            dns_server: clean_dns,
            error: None,
        },
        Err(err) => NetworkProfileResult {
            ok: false,
            proxy_rules: clean_proxy,
            dns_server: clean_dns,
            error: Some(err),
        },
    }
}

#[tauri::command]
pub fn window_minimize(window: WebviewWindow) {
    let _ = window.minimize();
}

#[tauri::command]
pub fn window_hide_to_tray(window: WebviewWindow) {
    let _ = window.hide();
}

#[tauri::command]
pub fn window_toggle_maximize(window: WebviewWindow) -> bool {
    let currently_max = window.is_maximized().unwrap_or(false);
    if currently_max {
        let _ = window.unmaximize();
        false
    } else {
        let _ = window.maximize();
        true
    }
}

#[tauri::command]
pub fn window_is_maximized(window: WebviewWindow) -> bool {
    window.is_maximized().unwrap_or(false)
}

#[tauri::command]
pub fn window_close(app: AppHandle, window: WebviewWindow, state: State<'_, AppState>) {
    if state.has_active_call() {
        let _ = window.hide();
        return;
    }
    state.is_quitting.store(true, Ordering::SeqCst);
    let _ = window.close();
    app.exit(0);
}

#[tauri::command]
pub fn app_quit(app: AppHandle, window: WebviewWindow, state: State<'_, AppState>) {
    if state.has_active_call() {
        let _ = window.hide();
        return;
    }
    state.is_quitting.store(true, Ordering::SeqCst);
    app.exit(0);
}

#[tauri::command]
pub fn show_notification(app: AppHandle, payload: NotificationPayload) -> bool {
    let title: String = payload
        .title
        .unwrap_or_else(|| "Mender".to_string())
        .chars()
        .take(100)
        .collect();
    let body: String = payload
        .body
        .unwrap_or_default()
        .chars()
        .take(300)
        .collect();

    let _ = payload.chat_id;
    let _ = payload.silent;

    app.notification()
        .builder()
        .title(title)
        .body(body)
        .show()
        .is_ok()
}

#[tauri::command]
pub async fn save_media_to_disk(
    app: AppHandle,
    payload: SaveMediaPayload,
) -> SaveMediaResult {
    let suggested = sanitize_filename(payload.filename.as_deref().unwrap_or("mender-media"));
    let default_dir = app.path().download_dir().ok();

    let dialog_app = app.clone();
    let selected_path = tauri::async_runtime::spawn_blocking(move || {
        let mut builder = dialog_app
            .dialog()
            .file()
            .set_title("Сохранить файл на компьютер")
            .set_file_name(&suggested);
        if let Some(dir) = default_dir {
            builder = builder.set_directory(dir);
        }
        builder.blocking_save_file()
    })
    .await
    .ok()
    .flatten();

    let Some(file_path_val) = selected_path else {
        return SaveMediaResult {
            saved: false,
            file_path: None,
            error: None,
        };
    };

    let Ok(path) = file_path_val.into_path() else {
        return SaveMediaResult {
            saved: false,
            file_path: None,
            error: Some("Invalid destination path".to_string()),
        };
    };

    let content_bytes: Option<Vec<u8>> = if let Some(raw_bytes) = payload.bytes {
        Some(raw_bytes)
    } else if let Some(data_url) = payload.data_url {
        data_url
            .split_once(',')
            .and_then(|(_, b64)| BASE64_STANDARD.decode(b64).ok())
    } else {
        None
    };

    let Some(data) = content_bytes else {
        return SaveMediaResult {
            saved: false,
            file_path: None,
            error: Some("Empty media payload".to_string()),
        };
    };

    match fs::write(&path, data) {
        Ok(()) => SaveMediaResult {
            saved: true,
            file_path: Some(path.to_string_lossy().to_string()),
            error: None,
        },
        Err(err) => SaveMediaResult {
            saved: false,
            file_path: None,
            error: Some(err.to_string()),
        },
    }
}

#[tauri::command]
pub fn open_external(app: AppHandle, url: String) -> bool {
    if !is_safe_external_url(&url) {
        return false;
    }
    app.opener().open_url(url, None::<&str>).is_ok()
}

#[tauri::command]
pub fn kv_read_all(state: State<'_, AppState>) -> Option<BTreeMap<String, String>> {
    read_kv_backup(&state.kv_path())
}

#[tauri::command]
pub fn kv_sync_all(state: State<'_, AppState>, entries: BTreeMap<String, String>) -> bool {
    write_kv_backup(&state.kv_path(), &entries).is_ok()
}

#[tauri::command]
pub fn call_update_state(state: State<'_, AppState>, payload: CallStatePayload) -> bool {
    let Ok(mut call) = state.call_state.lock() else {
        return false;
    };
    *call = CallState {
        active: payload.active.unwrap_or(false),
        call_id: payload.call_id.unwrap_or_default(),
        peer_name: payload
            .peer_name
            .unwrap_or_else(|| "Собеседник".to_string())
            .chars()
            .take(80)
            .collect(),
        call_type: match payload.call_type.as_deref() {
            Some("video") => "video".to_string(),
            _ => "audio".to_string(),
        },
        status: payload.status.unwrap_or_else(|| "idle".to_string()),
        status_text: payload.status_text.unwrap_or_default(),
        is_audio_muted: payload.is_audio_muted.unwrap_or(false),
        is_video_muted: payload.is_video_muted.unwrap_or(false),
        is_speaker_on: payload.is_speaker_on.unwrap_or(true),
        is_screen_sharing: payload.is_screen_sharing.unwrap_or(false),
        started_at_ms: payload.started_at_ms.unwrap_or(0),
    };
    true
}

#[tauri::command]
pub fn call_clear_state(state: State<'_, AppState>) -> bool {
    let Ok(mut call) = state.call_state.lock() else {
        return false;
    };
    call.active = false;
    call.call_id.clear();
    call.status = "idle".to_string();
    call.started_at_ms = 0;
    true
}
