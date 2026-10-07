//! Local settings kept in the app's config folder. Contains no secrets: the
//! device secret and the queue key live in the OS keychain (see secrets.rs).

use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

use crate::model::CloudConfig;

pub const DEFAULT_SERVER: &str = "https://print.threadflo.in";

#[derive(Debug, Serialize, Deserialize, Clone, Default)]
#[serde(default)]
pub struct LocalConfig {
    /// Threadflo Bridge server. Overridable with THREADFLO_BRIDGE_SERVER for staging.
    pub server_url: String,
    pub device_id: Option<String>,
    pub device_name: Option<String>,
    pub business_name: Option<String>,
    /// Folders the person on this computer has explicitly allowed Bridge to use.
    pub approved_folders: Vec<String>,
    /// Last configuration received from Threadflo, so Bridge works after a restart while offline.
    pub cloud: Option<CloudConfig>,
}

impl LocalConfig {
    pub fn path(dir: &Path) -> PathBuf {
        dir.join("bridge.json")
    }

    pub fn load(dir: &Path) -> Self {
        let mut cfg: LocalConfig = std::fs::read(Self::path(dir)).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default();
        if let Ok(server) = std::env::var("THREADFLO_BRIDGE_SERVER") {
            if server.starts_with("https://") || server.starts_with("http://localhost") || server.starts_with("http://print.localhost") {
                cfg.server_url = server;
            }
        }
        if cfg.server_url.is_empty() {
            cfg.server_url = DEFAULT_SERVER.to_string();
        }
        cfg
    }

    pub fn save(&self, dir: &Path) -> std::io::Result<()> {
        std::fs::create_dir_all(dir)?;
        let tmp = dir.join("bridge.json.tmp");
        std::fs::write(&tmp, serde_json::to_vec_pretty(self).unwrap_or_default())?;
        std::fs::rename(tmp, Self::path(dir))
    }

    pub fn folder(&self, which: &str) -> Option<String> {
        let c = self.cloud.as_ref()?;
        let path = if which == "import" { &c.folders.import } else { &c.folders.export };
        (!path.is_empty()).then(|| path.clone())
    }

    /// Folders Threadflo wants Bridge to use that the local person hasn't allowed yet.
    pub fn folders_needing_approval(&self) -> Vec<String> {
        ["import", "export"]
            .iter()
            .filter_map(|w| self.folder(w))
            .filter(|f| !self.approved_folders.iter().any(|a| a.eq_ignore_ascii_case(f)))
            .collect()
    }

    pub fn folder_approved(&self, path: &str) -> bool {
        self.approved_folders.iter().any(|a| a.eq_ignore_ascii_case(path))
    }
}
