//! Talks to Threadflo over HTTPS. The device secret is exchanged for a
//! 15-minute access token, refreshed automatically; every call carries only
//! that short-lived token.

use reqwest::StatusCode;
use serde::de::DeserializeOwned;
use serde::Serialize;
use serde_json::{json, Value};
use std::time::{Duration, Instant};
use tokio::sync::Mutex;

use crate::config::parse_server;
use crate::model::{Heartbeat, HeartbeatResponse, InstructionResult, PairResponse, PollResponse, TokenResponse};

#[derive(Debug)]
pub enum CloudError {
    /// No internet / server unreachable. Work continues offline.
    Offline(String),
    /// This computer was removed from Bridge in Threadflo.
    Revoked,
    /// Credentials missing or rejected.
    Unauthorized,
    /// The server refused the request (message is human-readable).
    Rejected { status: u16, message: String, code: Option<String> },
}

impl std::fmt::Display for CloudError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            CloudError::Offline(d) => write!(f, "Can't reach Threadflo right now ({d})"),
            CloudError::Revoked => write!(f, "This computer was removed from Threadflo Bridge"),
            CloudError::Unauthorized => write!(f, "Bridge needs to be paired again"),
            CloudError::Rejected { message, .. } => write!(f, "{message}"),
        }
    }
}

struct Token {
    value: String,
    refresh_after: Instant,
}

pub struct Cloud {
    http: reqwest::Client,
    base: String,
    credentials: Mutex<Option<(String, String)>>,
    token: Mutex<Option<Token>>,
}

impl Cloud {
    pub fn new(base: &str) -> Self {
        let origin = parse_server(base);
        let http = reqwest::Client::builder()
            .user_agent(format!("ThreadfloBridge/{}", env!("CARGO_PKG_VERSION")))
            .connect_timeout(Duration::from_secs(10))
            .timeout(Duration::from_secs(40)) // long-poll holds up to 20s
            .redirect(reqwest::redirect::Policy::none())
            .https_only(!origin.is_some_and(|o| o.loopback))
            .build()
            .expect("http client");
        Cloud { http, base: base.trim_end_matches('/').to_string(), credentials: Mutex::new(None), token: Mutex::new(None) }
    }

    pub fn base(&self) -> &str {
        &self.base
    }

    pub async fn set_credentials(&self, device_id: String, secret: String) {
        *self.credentials.lock().await = Some((device_id, secret));
        *self.token.lock().await = None;
    }

    pub async fn clear(&self) {
        *self.credentials.lock().await = None;
        *self.token.lock().await = None;
    }

    pub async fn has_credentials(&self) -> bool {
        self.credentials.lock().await.is_some()
    }

    async fn post_raw<B: Serialize>(&self, path: &str, body: &B, bearer: Option<&str>) -> Result<Value, CloudError> {
        let mut req = self.http.post(format!("{}{}", self.base, path)).json(body);
        if let Some(t) = bearer {
            req = req.bearer_auth(t);
        }
        let res = req.send().await.map_err(|e| CloudError::Offline(short(&e)))?;
        let status = res.status();
        let value: Value = res.json().await.unwrap_or(Value::Null);
        if status.is_success() {
            return Ok(value);
        }
        let code = value.get("code").and_then(Value::as_str).map(str::to_string);
        if code.as_deref() == Some("device_revoked") {
            return Err(CloudError::Revoked);
        }
        if status == StatusCode::UNAUTHORIZED {
            return Err(CloudError::Unauthorized);
        }
        if status.is_server_error() || status == StatusCode::TOO_MANY_REQUESTS {
            return Err(CloudError::Offline(format!("server answered {status}")));
        }
        let message = value.get("error").and_then(Value::as_str).unwrap_or("Threadflo refused the request.").to_string();
        Err(CloudError::Rejected { status: status.as_u16(), message, code })
    }

    pub async fn pair(
        &self,
        code: &str,
        name: &str,
        os: &str,
        os_version: &str,
        capabilities: &[&str],
    ) -> Result<PairResponse, CloudError> {
        let body = json!({ "code": code, "name": name, "os": os, "osVersion": os_version, "bridgeVersion": env!("CARGO_PKG_VERSION"), "capabilities": capabilities });
        let v = self.post_raw("/api/bridge/agent/pair", &body, None).await?;
        let paired: PairResponse = serde_json::from_value(v).map_err(|e| CloudError::Offline(e.to_string()))?;
        *self.credentials.lock().await = Some((paired.device_id.clone(), paired.device_secret.clone()));
        *self.token.lock().await =
            Some(Token { value: paired.access_token.clone(), refresh_after: Instant::now() + Duration::from_secs(12 * 60) });
        Ok(paired)
    }

    async fn access_token(&self, force: bool) -> Result<String, CloudError> {
        let mut token = self.token.lock().await;
        if let Some(t) = token.as_ref() {
            if !force && Instant::now() < t.refresh_after {
                return Ok(t.value.clone());
            }
        }
        let (device_id, secret) = self.credentials.lock().await.clone().ok_or(CloudError::Unauthorized)?;
        let v = self.post_raw("/api/bridge/agent/token", &json!({ "deviceId": device_id, "deviceSecret": secret }), None).await?;
        let fresh: TokenResponse = serde_json::from_value(v).map_err(|e| CloudError::Offline(e.to_string()))?;
        let _ = fresh.access_token_expires_at;
        // Refresh well before the 15-minute expiry.
        *token = Some(Token { value: fresh.access_token.clone(), refresh_after: Instant::now() + Duration::from_secs(12 * 60) });
        Ok(fresh.access_token)
    }

    /// Authenticated POST with one transparent token refresh on 401.
    async fn call<B: Serialize, T: DeserializeOwned>(&self, path: &str, body: &B) -> Result<T, CloudError> {
        let token = self.access_token(false).await?;
        let value = match self.post_raw(path, body, Some(&token)).await {
            Err(CloudError::Unauthorized) => {
                let token = self.access_token(true).await?;
                self.post_raw(path, body, Some(&token)).await?
            }
            other => other?,
        };
        serde_json::from_value(value).map_err(|e| CloudError::Offline(format!("unexpected reply: {e}")))
    }

    pub async fn heartbeat(&self, hb: &Heartbeat) -> Result<HeartbeatResponse, CloudError> {
        self.call("/api/bridge/agent/heartbeat", hb).await
    }

    pub async fn desktop(&self, action: &str, input: &Value) -> Result<Value, CloudError> {
        self.call("/api/bridge/agent/workspace", &json!({ "action": action, "input": input })).await
    }

    pub async fn poll(&self, wait_seconds: u64) -> Result<PollResponse, CloudError> {
        self.call("/api/bridge/agent/poll", &json!({ "waitSeconds": wait_seconds, "maxJobs": 5 })).await
    }

    pub async fn tally_research<B: Serialize, T: DeserializeOwned>(&self, body: &B) -> Result<T, CloudError> {
        self.call("/api/bridge/agent/research-tally", body).await
    }

    /// Returns `stop = true` when Threadflo says to stop printing this job (cancelled, or superseded).
    pub async fn report_print(
        &self,
        job_id: &str,
        attempt: u32,
        status: &str,
        labels_printed: u32,
        error_code: Option<&str>,
        error_detail: Option<&str>,
    ) -> Result<bool, CloudError> {
        let body = json!({ "attempt": attempt, "status": status, "labelsPrinted": labels_printed, "errorCode": error_code, "errorDetail": error_detail });
        let v: Value = self.call(&format!("/api/bridge/agent/print-jobs/{job_id}"), &body).await?;
        Ok(v.get("stop").and_then(Value::as_bool).unwrap_or(false))
    }

    pub async fn report_sync(
        &self,
        job_id: &str,
        attempt: u32,
        result: Option<&InstructionResult>,
        released: bool,
    ) -> Result<(), CloudError> {
        let body = json!({ "attempt": attempt, "result": result, "released": released });
        let _: Value = self.call(&format!("/api/bridge/agent/sync-jobs/{job_id}"), &body).await?;
        Ok(())
    }

    pub async fn logs(&self, entries: &[Value]) -> Result<(), CloudError> {
        let _: Value = self.call("/api/bridge/agent/logs", &json!({ "entries": entries })).await?;
        Ok(())
    }
}

fn short(e: &reqwest::Error) -> String {
    if e.is_timeout() {
        "timed out".into()
    } else if e.is_connect() {
        "no connection".into()
    } else {
        e.to_string().chars().take(160).collect()
    }
}
