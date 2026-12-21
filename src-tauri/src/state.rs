use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::AtomicBool;
use std::sync::Mutex;
use url::Url;

pub const DEFAULT_REMOTE_ORIGIN: &str = "https://mender-sigma.vercel.app";
pub const CONFIG_FILE_NAME: &str = "desktop-config.json";
pub const KV_FILE_NAME: &str = "desktop-kv.json";

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DesktopConfig {
    pub remote_origin: String,
    pub proxy_rules: Option<String>,
    pub dns_server: Option<String>,
}

impl Default for DesktopConfig {
    fn default() -> Self {
        Self {
            remote_origin: DEFAULT_REMOTE_ORIGIN.to_string(),
            proxy_rules: None,
            dns_server: None,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CallState {
    pub active: bool,
    pub call_id: String,
    pub peer_name: String,
    pub call_type: String,
    pub status: String,
    pub status_text: String,
    pub is_audio_muted: bool,
    pub is_video_muted: bool,
    pub is_speaker_on: bool,
    pub is_screen_sharing: bool,
    pub started_at_ms: i64,
}

impl Default for CallState {
    fn default() -> Self {
        Self {
            active: false,
            call_id: String::new(),
            peer_name: "Собеседник".to_string(),
            call_type: "audio".to_string(),
            status: "idle".to_string(),
            status_text: String::new(),
            is_audio_muted: false,
            is_video_muted: false,
            is_speaker_on: true,
            is_screen_sharing: false,
            started_at_ms: 0,
        }
    }
}

pub struct AppState {
    pub config: Mutex<DesktopConfig>,
    pub call_state: Mutex<CallState>,
    pub is_quitting: AtomicBool,
    pub data_dir: PathBuf,
}

impl AppState {
    pub fn new(data_dir: PathBuf) -> Self {
        let _ = fs::create_dir_all(&data_dir);
        let config = load_config(&data_dir);
        Self {
            config: Mutex::new(config),
            call_state: Mutex::new(CallState::default()),
            is_quitting: AtomicBool::new(false),
            data_dir,
        }
    }

    pub fn config_path(&self) -> PathBuf {
        self.data_dir.join(CONFIG_FILE_NAME)
    }

    pub fn kv_path(&self) -> PathBuf {
        self.data_dir.join(KV_FILE_NAME)
    }

    pub fn has_active_call(&self) -> bool {
        self.call_state
            .lock()
            .map(|state| state.active)
            .unwrap_or(false)
    }
}

pub fn normalize_remote_origin(raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }
    let parsed = Url::parse(trimmed).ok()?;
    match parsed.scheme() {
        "http" | "https" => {
            let host = parsed.host_str()?;
            let port_part = parsed
                .port()
                .map(|p| format!(":{p}"))
                .unwrap_or_default();
            Some(format!("{}://{}{}", parsed.scheme(), host, port_part))
        }
        _ => None,
    }
}

pub fn load_config(data_dir: &Path) -> DesktopConfig {
    let path = data_dir.join(CONFIG_FILE_NAME);
    let Ok(raw) = fs::read_to_string(path) else {
        return DesktopConfig::default();
    };
    let mut cfg: DesktopConfig = serde_json::from_str(&raw).unwrap_or_default();
    cfg.remote_origin = normalize_remote_origin(&cfg.remote_origin)
        .unwrap_or_else(|| DEFAULT_REMOTE_ORIGIN.to_string());
    cfg
}

pub fn save_config(data_dir: &Path, cfg: &DesktopConfig) -> Result<(), String> {
    fs::create_dir_all(data_dir).map_err(|e| e.to_string())?;
    let json = serde_json::to_string_pretty(cfg).map_err(|e| e.to_string())?;
    fs::write(data_dir.join(CONFIG_FILE_NAME), json).map_err(|e| e.to_string())
}

pub fn read_kv_backup(path: &Path) -> Option<BTreeMap<String, String>> {
    let raw = fs::read_to_string(path).ok()?;
    let parsed: BTreeMap<String, String> = serde_json::from_str(&raw).ok()?;
    let clean: BTreeMap<String, String> = parsed
        .into_iter()
        .filter(|(k, _)| k.starts_with("mender_"))
        .collect();
    Some(clean)
}

pub fn write_kv_backup(path: &Path, entries: &BTreeMap<String, String>) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let clean: BTreeMap<&String, &String> = entries
        .iter()
        .filter(|(k, _)| k.starts_with("mender_"))
        .collect();
    let json = serde_json::to_string(&clean).map_err(|e| e.to_string())?;
    fs::write(path, json).map_err(|e| e.to_string())
}

pub fn sanitize_filename(name: &str) -> String {
    let fallback = "mender-media";
    let base = name
        .replace(['<', '>', ':', '"', '/', '\\', '|', '?', '*'], "_")
        .replace("..", "_");
    let trimmed = base.trim();
    if trimmed.is_empty() {
        fallback.to_string()
    } else {
        trimmed.chars().take(120).collect()
    }
}

pub fn is_safe_external_url(raw: &str) -> bool {
    Url::parse(raw)
        .map(|u| matches!(u.scheme(), "http" | "https"))
        .unwrap_or(false)
}
