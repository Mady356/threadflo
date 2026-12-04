//! Local settings kept in the app's config folder. Contains no secrets: the
//! device secret and the queue key live in the OS keychain (see secrets.rs).

use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

use crate::model::CloudConfig;

pub const DEFAULT_SERVER: &str = "https://app.threadflo.in";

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

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ServerOrigin {
    pub canonical: String,
    pub loopback: bool,
}

/// HTTPS, or HTTP only when the host is actually loopback. No userinfo, path, or prefix match.
pub fn parse_server(raw: &str) -> Option<ServerOrigin> {
    let raw = raw.trim().trim_end_matches('/');
    let (scheme, rest) = raw.split_once("://")?;
    let scheme = scheme.to_ascii_lowercase();
    if scheme != "https" && scheme != "http" { return None; }
    if rest.is_empty() || rest.contains(['/', '\\', '?', '#', '@', ' ']) { return None; }
    let (host, port) = split_host_port(rest)?;
    let loopback = matches!(host.as_str(), "localhost" | "127.0.0.1" | "::1" | "print.localhost");
    if scheme == "http" && !loopback { return None; }
    let shown = if host == "::1" { "[::1]".to_string() } else { host };
    let default_port = (scheme == "https" && port == Some(443)) || (scheme == "http" && port == Some(80));
    let canonical = match port {
        Some(p) if !default_port => format!("{scheme}://{shown}:{p}"),
        _ => format!("{scheme}://{shown}"),
    };
    Some(ServerOrigin { canonical, loopback })
}

fn split_host_port(rest: &str) -> Option<(String, Option<u16>)> {
    if let Some(body) = rest.strip_prefix('[') {
        let (host, tail) = body.split_once(']')?;
        if host != "::1" { return None; }
        let port = if tail.is_empty() { None } else { Some(tail.strip_prefix(':')?.parse::<u16>().ok()?) };
        if port == Some(0) { return None; }
        return Some(("::1".into(), port));
    }
    if rest.matches(':').count() > 1 { return None; }
    let (host, port) = if let Some((host, port)) = rest.rsplit_once(':') {
        if !port.chars().all(|c| c.is_ascii_digit()) { return None; }
        let port = port.parse::<u16>().ok()?;
        if port == 0 { return None; }
        (host, Some(port))
    } else {
        (rest, None)
    };
    let host = host.to_ascii_lowercase();
    if !host_ok(&host) { return None; }
    Some((host, port))
}

fn host_ok(host: &str) -> bool {
    if host.is_empty() || host.len() > 253 || host.starts_with('.') || host.ends_with('.') { return false; }
    host.split('.').all(|label| {
        !label.is_empty() && label.len() <= 63 && !label.starts_with('-') && !label.ends_with('-')
            && label.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
    })
}

pub fn origin_tag(canonical: &str) -> String {
    canonical.replace("://[", "_").replace("]::", "_").replace("://", "_").replace(':', "_").replace('[', "").replace(']', "")
}

impl LocalConfig {
    pub fn path(dir: &Path) -> PathBuf {
        dir.join("bridge.json")
    }

    /// Production keeps the historical profile root. Every other origin gets its own directory.
    pub fn state_dir(root: &Path, server: &str) -> PathBuf {
        let origin = parse_server(server).map(|o| o.canonical).unwrap_or_else(|| DEFAULT_SERVER.to_string());
        if origin == DEFAULT_SERVER { root.to_path_buf() } else { root.join("origins").join(origin_tag(&origin)) }
    }

    /// None means the historical production keychain accounts, so an upgrade keeps its pairing.
    pub fn secret_scope(server: &str) -> Option<String> {
        let origin = parse_server(server).map(|o| o.canonical).unwrap_or_else(|| DEFAULT_SERVER.to_string());
        (origin != DEFAULT_SERVER).then(|| origin_tag(&origin))
    }

    pub fn load(dir: &Path) -> Self {
        let root = read_config(&Self::path(dir));
        let from_env = std::env::var("THREADFLO_BRIDGE_SERVER").ok().and_then(|s| parse_server(&s).map(|o| o.canonical));
        let from_file = parse_server(&root.server_url).map(|o| o.canonical);
        let server = from_env.clone().or(from_file.clone()).unwrap_or_else(|| DEFAULT_SERVER.to_string());
        let mut cfg = if server == DEFAULT_SERVER {
            let mut cfg = root;
            // A file whose saved server is a different origin must not donate its device to production.
            if from_env.is_some() && from_file.as_deref().is_some_and(|saved| saved != DEFAULT_SERVER) {
                cfg.device_id = None;
                cfg.device_name = None;
                cfg.business_name = None;
                cfg.cloud = None;
            }
            cfg
        } else {
            read_config(&Self::state_dir(dir, &server).join("bridge.json"))
        };
        cfg.server_url = server;
        cfg
    }

    pub fn save(&self, dir: &Path) -> std::io::Result<()> {
        let state = Self::state_dir(dir, &self.server_url);
        std::fs::create_dir_all(&state)?;
        let tmp = state.join("bridge.json.tmp");
        std::fs::write(&tmp, serde_json::to_vec_pretty(self).unwrap_or_default())?;
        std::fs::rename(tmp, state.join("bridge.json"))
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

fn read_config(path: &Path) -> LocalConfig {
    std::fs::read(path).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accepts_https_and_real_loopback_only() {
        assert_eq!(parse_server("https://app.threadflo.in").unwrap().canonical, DEFAULT_SERVER);
        assert!(parse_server("http://127.0.0.1:3000").unwrap().loopback);
        assert!(parse_server("http://[::1]:3000").unwrap().loopback);
        assert!(parse_server("http://print.localhost:3000").unwrap().loopback);
        assert!(parse_server("http://localhost.evil.com").is_none());
        assert!(parse_server("http://print.localhost.evil.com").is_none());
        assert!(parse_server("https://user:secret@app.threadflo.in").is_none());
        assert!(parse_server("https://app.threadflo.in/bridge").is_none());
    }

    #[test]
    fn staging_state_does_not_reuse_production_pairing() {
        let root = std::env::temp_dir().join(format!("threadflo-bridge-origin-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        std::fs::create_dir_all(&root).unwrap();
        let production = LocalConfig { server_url: DEFAULT_SERVER.into(), device_id: Some("prod-device".into()), ..LocalConfig::default() };
        production.save(&root).unwrap();
        std::env::set_var("THREADFLO_BRIDGE_SERVER", "https://staging.threadflo.in");
        let staging = LocalConfig::load(&root);
        std::env::remove_var("THREADFLO_BRIDGE_SERVER");
        assert_eq!(staging.server_url, "https://staging.threadflo.in");
        assert!(staging.device_id.is_none());
        assert_ne!(LocalConfig::state_dir(&root, &staging.server_url), root);
        let saved = LocalConfig { device_id: Some("stage-device".into()), ..staging };
        saved.save(&root).unwrap();
        let again = LocalConfig::load(&root);
        assert_eq!(again.device_id.as_deref(), Some("prod-device"));
        let stage_file = std::fs::read_to_string(root.join("origins").join(origin_tag("https://staging.threadflo.in")).join("bridge.json")).unwrap();
        assert!(stage_file.contains("stage-device"));
        assert!(!stage_file.contains("prod-device"));
        let _ = std::fs::remove_dir_all(&root);
    }
}
