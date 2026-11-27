//! Wire types for the Threadflo Bridge agent API (app/api/bridge/agent/*).
//! Field names follow the server's camelCase JSON.

use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

use crate::engine::label::{self, Align, Element, LabelRow, Template};

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PairResponse {
    pub device_id: String,
    pub device_secret: String,
    pub access_token: String,
    pub access_token_expires_at: String,
    pub device_name: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TokenResponse {
    pub access_token: String,
    pub access_token_expires_at: String,
}

#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct DiscoveredPrinter {
    pub system_name: String,
    pub driver: Option<String>,
    pub port: Option<String>,
    pub is_default: bool,
    pub status: &'static str,
}

#[derive(Debug, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct Heartbeat {
    pub bridge_version: String,
    pub os_version: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub printers: Option<Vec<DiscoveredPrinter>>,
    pub printer_statuses: BTreeMap<String, &'static str>,
    pub queue: QueueHealth,
    pub capabilities: Vec<&'static str>,
    pub uptime_seconds: u64,
    pub cloud_latency_ms: Option<u64>,
    pub autostart: Option<bool>,
    pub folders: FolderHealth,
    pub connections: BTreeMap<String, ConnectionHealth>,
}

#[derive(Debug, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct ConnectionHealth {
    pub reachable: bool,
    pub company: Option<String>,
    pub company_guid: Option<String>,
    pub code: Option<String>,
}

#[derive(Debug, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct QueueHealth {
    pub pending: usize,
    pub offline_held: usize,
}

#[derive(Debug, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct FolderHealth {
    pub import: Option<String>,
    pub export: Option<String>,
    pub approved: bool,
}

#[derive(Debug, Deserialize, Serialize, Clone, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct CloudConfig {
    pub device_name: String,
    pub heartbeat_seconds: u64,
    pub poll_wait_seconds: u64,
    pub launch_on_startup: bool,
    pub auto_reconnect: bool,
    pub allow_offline_queue: bool,
    pub local_queue_limit: usize,
    pub folders: CloudFolders,
    pub erp_targets: Vec<ErpTarget>,
}

#[derive(Debug, Deserialize, Serialize, Clone, Default)]
#[serde(default)]
pub struct CloudFolders {
    pub import: String,
    pub export: String,
}

#[derive(Debug, Deserialize, Serialize, Clone, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct ErpTarget {
    pub connection_id: String,
    pub provider: String,
    pub host: String,
    pub port: u16,
    pub company: Option<String>,
    pub company_guid: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HeartbeatResponse {
    pub config: CloudConfig,
}

#[derive(Debug, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct PollResponse {
    pub print_jobs: Vec<PrintJob>,
    pub sync_jobs: Vec<SyncJob>,
    pub discover_printers: bool,
}

#[derive(Deserialize)]
pub struct ResearchPoll {
    pub task: Option<ResearchClaim>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ResearchClaim {
    pub job_id: String,
    pub lease: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ResearchExport {
    pub connection_id: String,
    pub company: String,
    pub company_guid: String,
    pub xml: String,
}

#[derive(Debug, Deserialize, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct PrintJob {
    #[serde(default)]
    pub document: Option<crate::engine::document::Document>,
    pub id: String,
    pub attempt: u32,
    pub kind: String,
    pub title: String,
    pub printer: PrinterTarget,
    pub template: Option<TemplateJson>,
    pub labels: Vec<LabelRowJson>,
    pub quantity: u32,
    pub start_at: u32,
}

#[derive(Debug, Deserialize, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct PrinterTarget {
    pub system_name: String,
    pub language: String,
    pub dpi: u32,
}

#[derive(Debug, Deserialize, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct TemplateJson {
    pub width_mm: f64,
    pub height_mm: f64,
    pub gap_mm: f64,
    pub elements: Vec<ElementJson>,
}

#[derive(Debug, Deserialize, Serialize, Clone)]
#[serde(tag = "type", rename_all = "lowercase")]
pub enum ElementJson {
    Barcode {
        x: f64,
        y: f64,
        w: f64,
        h: f64,
        field: String,
        symbology: String,
        #[serde(rename = "showText")]
        show_text: bool,
    },
    Qr {
        x: f64,
        y: f64,
        size: f64,
        field: String,
    },
    Text {
        x: f64,
        y: f64,
        w: f64,
        #[serde(rename = "fontSize")]
        font_size: f64,
        bold: bool,
        align: String,
        field: String,
        text: String,
    },
    Line {
        x: f64,
        y: f64,
        w: f64,
        h: f64,
    },
}

#[derive(Debug, Deserialize, Serialize, Clone)]
pub struct LabelRowJson {
    pub copies: u32,
    pub fields: BTreeMap<String, String>,
}

impl TemplateJson {
    pub fn to_core(&self) -> Template {
        Template {
            width_mm: self.width_mm,
            height_mm: self.height_mm,
            gap_mm: self.gap_mm,
            elements: self
                .elements
                .iter()
                .map(|e| match e {
                    ElementJson::Barcode { x, y, w, h, field, symbology, show_text } => Element::Barcode {
                        x: *x,
                        y: *y,
                        w: *w,
                        h: *h,
                        field: field.clone(),
                        ean13: symbology == "ean13",
                        show_text: *show_text,
                    },
                    ElementJson::Qr { x, y, size, field } => Element::Qr { x: *x, y: *y, size: *size, field: field.clone() },
                    ElementJson::Text { x, y, w, font_size, bold, align, field, text } => Element::Text {
                        x: *x,
                        y: *y,
                        w: *w,
                        font_size: *font_size,
                        bold: *bold,
                        align: match align.as_str() {
                            "center" => Align::Center,
                            "right" => Align::Right,
                            _ => Align::Left,
                        },
                        field: field.clone(),
                        text: text.clone(),
                    },
                    ElementJson::Line { x, y, w, h } => Element::Line { x: *x, y: *y, w: *w, h: *h },
                })
                .collect(),
        }
    }
}

pub fn rows_to_core(rows: &[LabelRowJson]) -> Vec<LabelRow> {
    rows.iter().map(|r| LabelRow { copies: r.copies, fields: r.fields.clone() }).collect()
}

pub fn language(name: &str) -> Option<label::Language> {
    match name {
        "zpl" => Some(label::Language::Zpl),
        "tspl" => Some(label::Language::Tspl),
        _ => None,
    }
}

#[derive(Debug, Deserialize, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct SyncJob {
    pub id: String,
    pub attempt: u32,
    pub operation: String,
    pub instruction: Instruction,
}

/// Transport-level instruction (see AgentInstruction in lib/bridge/types.ts).
#[derive(Debug, Deserialize, Serialize, Clone)]
#[serde(tag = "transport", rename_all = "snake_case")]
pub enum Instruction {
    LocalHttp {
        #[serde(default, rename = "expectedCompanyGuid")]
        expected_company_guid: Option<String>,
        #[serde(default, rename = "expectedCompany")]
        expected_company: Option<String>,
        host: String,
        port: u16,
        method: String,
        path: String,
        #[serde(rename = "contentType")]
        content_type: Option<String>,
        body: Option<String>,
        #[serde(rename = "timeoutMs")]
        timeout_ms: Option<u64>,
    },
    FolderWrite {
        folder: String,
        #[serde(rename = "fileName")]
        file_name: String,
        content: String,
    },
    FolderList {
        folder: String,
        pattern: Option<String>,
    },
    FolderRead {
        folder: String,
        #[serde(rename = "fileName")]
        file_name: String,
    },
    OdbcQuery {
        dsn: String,
        query: String,
    },
    Unsupported {
        reason: String,
    },
}

#[derive(Debug, Serialize, Deserialize, Clone, Default)]
#[serde(rename_all = "camelCase")]
pub struct InstructionResult {
    pub ok: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub code: Option<String>,
    pub retryable: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub status: Option<u16>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub body: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub files: Option<Vec<FileInfo>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub detail: Option<String>,
}

impl InstructionResult {
    pub fn fail(code: &str, retryable: bool, detail: impl Into<String>) -> Self {
        InstructionResult { ok: false, code: Some(code.into()), retryable, detail: Some(detail.into()), ..Default::default() }
    }
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct FileInfo {
    pub name: String,
    pub size: u64,
    pub modified_at: String,
}

/// Something waiting to be told to Threadflo (kept in the local queue while offline).
#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum Report {
    Print { job_id: String, attempt: u32, status: String, labels_printed: u32, error_code: Option<String>, error_detail: Option<String> },
    Sync { job_id: String, attempt: u32, result: Option<InstructionResult>, released: bool },
}

/// A claimed job kept in the local queue until its result is reported.
#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum QueuedJob {
    Print { job: PrintJob, printed: u32, #[serde(default = "legacy_submission_unknown")] submission_pending: bool },
    Sync { job: SyncJob, started: bool },
}

// Old helper versions did not persist submission intent. On upgrade an old
// queued record is uncertain, even if its saved acknowledgement count is zero.
fn legacy_submission_unknown() -> bool { true }
