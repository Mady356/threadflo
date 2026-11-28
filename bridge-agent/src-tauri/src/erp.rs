//! Executes transport-level instructions for ERP connectors. The agent does
//! not know what a voucher means: it posts the request Threadflo built to a
//! local system, or reads/writes an approved folder, and returns the raw reply.

use std::path::{Component, Path, PathBuf};
use std::time::Duration;

use crate::config::LocalConfig;
use crate::engine::netguard;
use crate::model::{FileInfo, Instruction, InstructionResult};

pub async fn execute(instruction: &Instruction, cfg: &LocalConfig) -> InstructionResult {
    match instruction {
        Instruction::LocalHttp { host, port, method, path, content_type, body, timeout_ms, expected_company_guid, expected_company } => {
            let allow: Vec<(String, u16)> =
                cfg.cloud.as_ref().map(|c| c.erp_targets.iter().map(|t| (t.host.clone(), t.port)).collect()).unwrap_or_default();
            if !netguard::target_allowed(host, *port, &allow) {
                return InstructionResult::fail(
                    "not_permitted",
                    false,
                    format!("{host}:{port} is not an allowed local ERP address for this computer"),
                );
            }
            if let Some(guid) = expected_company_guid {
                let probe = "<ENVELOPE><HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST><TYPE>Collection</TYPE><ID>Threadflo Companies</ID></HEADER><BODY><DESC><STATICVARIABLES><SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT></STATICVARIABLES><TDL><TDLMESSAGE><COLLECTION NAME=\"Threadflo Companies\"><TYPE>Company</TYPE><FETCH>NAME,GUID</FETCH></COLLECTION></TDLMESSAGE></TDL></DESC></BODY></ENVELOPE>";
                let check = local_http(host,*port,"POST","/",Some("text/xml"),Some(probe),8_000).await;
                if !check.ok { return check; }
                if !company_matches(check.body.as_deref().unwrap_or(""),expected_company.as_deref().unwrap_or(""),guid) {
                    return InstructionResult::fail("tally_company_mismatch",false,"Pinned Tally company identity was not verified; operation not sent");
                }
            }
            local_http(host, *port, method, path, content_type.as_deref(), body.as_deref(), timeout_ms.unwrap_or(15_000)).await
        }
        Instruction::FolderWrite { folder, file_name, content } => match approved_folder(cfg, folder) {
            Err(r) => r,
            Ok(dir) => {
                let Some(name) = safe_file_name(file_name) else {
                    return InstructionResult::fail("not_permitted", false, "invalid file name");
                };
                let target = dir.join(&name);
                let tmp = dir.join(format!(".{name}.tmp"));
                // Write to a temp file then rename, so the ERP never imports a half-written file.
                let result = async {
                    tokio::fs::create_dir_all(&dir).await?;
                    tokio::fs::write(&tmp, content.as_bytes()).await?;
                    tokio::fs::rename(&tmp, &target).await
                }
                .await;
                match result {
                    Ok(()) => InstructionResult { ok: true, detail: Some(name), ..Default::default() },
                    Err(e) => InstructionResult::fail("folder_missing", false, e.to_string()),
                }
            }
        },
        Instruction::FolderList { folder, pattern } => match approved_folder(cfg, folder) {
            Err(r) => r,
            Ok(dir) => match list(&dir, pattern.as_deref()).await {
                Ok(files) => InstructionResult { ok: true, files: Some(files), ..Default::default() },
                Err(e) => InstructionResult::fail("folder_missing", false, e.to_string()),
            },
        },
        Instruction::FolderRead { folder, file_name } => match approved_folder(cfg, folder) {
            Err(r) => r,
            Ok(dir) => {
                let Some(name) = safe_file_name(file_name) else {
                    return InstructionResult::fail("not_permitted", false, "invalid file name");
                };
                match tokio::fs::metadata(dir.join(&name)).await {
                    Ok(m) if m.len() > 5 * 1024 * 1024 => InstructionResult::fail("http_error", false, "file larger than 5 MB"),
                    Ok(_) => match tokio::fs::read_to_string(dir.join(&name)).await {
                        Ok(body) => InstructionResult { ok: true, body: Some(body), ..Default::default() },
                        Err(e) => InstructionResult::fail("not_found", false, e.to_string()),
                    },
                    Err(e) => InstructionResult::fail("not_found", false, e.to_string()),
                }
            }
        },
        // Database access is not part of this version; say so plainly.
        Instruction::OdbcQuery { .. } => {
            InstructionResult::fail("odbc_unavailable", false, "ODBC is not supported by this version of Bridge")
        }
        Instruction::Unsupported { reason } => InstructionResult::fail("not_supported", false, reason.clone()),
    }
}

pub(crate) fn company_matches(xml: &str, wanted_name: &str, wanted_guid: &str) -> bool {
    use quick_xml::{Reader, events::Event};
    if xml.len()>2_000_000 || wanted_name.is_empty() || wanted_guid.is_empty() { return false; }
    let mut reader = Reader::from_str(xml);
    let mut name = String::new(); let mut guid = String::new();
    let mut in_company = false; let mut field = String::new(); let mut matches = 0;
    loop {
        match reader.read_event() {
            Ok(Event::DocType(_)) | Err(_) => return false,
            Ok(Event::Start(e)) => {
                if e.name().as_ref()=="COMPANY" {
                    if in_company { return false; }
                    in_company=true; name.clear(); guid.clear();
                    for a in e.attributes() { let Ok(a)=a else {return false}; if a.key.as_ref()=="NAME" { let Ok(v)=a.normalized_value(quick_xml::XmlVersion::Implicit1_0) else {return false}; name=v.into_owned(); } }
                }
                field=e.name().as_ref().to_string();
            }
            Ok(Event::Text(e)) if in_company => {
                let Ok(v)=quick_xml::escape::unescape(e.as_ref()) else {return false};
                if field=="GUID" { guid.push_str(&v); }
                // NAME attribute is authoritative and handles escaped characters.
            }
            Ok(Event::End(e)) => {
                if e.name().as_ref()=="COMPANY" { if name==wanted_name && guid.trim()==wanted_guid {matches+=1;} in_company=false; }
                field.clear();
            }
            Ok(Event::Eof) => return matches==1 && !in_company,
            _ => {},
        }
    }
}

pub(crate) async fn tally_health(target: &crate::model::ErpTarget) -> InstructionResult {
    if target.provider != "tally"
        || !netguard::target_allowed(&target.host, target.port, &[(target.host.clone(), target.port)])
    {
        return InstructionResult::fail("not_permitted", false, "Tally diagnostic target is not permitted");
    }
    let probe = "<ENVELOPE><HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST><TYPE>Collection</TYPE><ID>Threadflo Companies</ID></HEADER><BODY><DESC><STATICVARIABLES><SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT></STATICVARIABLES><TDL><TDLMESSAGE><COLLECTION NAME=\"Threadflo Companies\"><TYPE>Company</TYPE><FETCH>NAME,GUID</FETCH></COLLECTION></TDLMESSAGE></TDL></DESC></BODY></ENVELOPE>";
    let result = local_http(&target.host, target.port, "POST", "/", Some("text/xml"), Some(probe), 8_000).await;
    if !result.ok {
        return result;
    }
    match (&target.company, &target.company_guid) {
        (Some(company), Some(guid)) if company_matches(result.body.as_deref().unwrap_or(""), company, guid) => result,
        (Some(_), Some(_)) => InstructionResult::fail("tally_company_mismatch", false, "Selected Tally company and GUID were not both verified"),
        _ => InstructionResult::fail("tally_company_unpinned", false, "Select and verify a Tally company before synchronising"),
    }
}

#[cfg(test)] mod company_tests {
    use super::*;
    #[test] fn fences_company_replacement_and_unsafe_xml() {
        let xml="<ENVELOPE><COMPANY NAME=\"Shop &amp; Co\"><GUID>abc</GUID></COMPANY></ENVELOPE>";
        assert!(company_matches(xml,"Shop & Co","abc"));
        assert!(!company_matches(xml,"Shop & Co","replacement"));
        assert!(!company_matches("<!DOCTYPE ENVELOPE><ENVELOPE/>","Shop","abc"));
        assert!(!company_matches("<broken>","Shop","abc"));
    }
}

pub(crate) async fn local_http(
    host: &str,
    port: u16,
    method: &str,
    path: &str,
    content_type: Option<&str>,
    body: Option<&str>,
    timeout_ms: u64,
) -> InstructionResult {
    local_http_inner(host, port, method, path, content_type, body, timeout_ms, false).await
}

pub(crate) async fn research_http(host: &str, port: u16, xml: &str) -> InstructionResult {
    local_http_inner(host, port, "POST", "/", Some("text/xml; charset=utf-8"), Some(xml), 60_000, true).await
}

async fn local_http_inner(
    host: &str, port: u16, method: &str, path: &str, content_type: Option<&str>, body: Option<&str>, timeout_ms: u64, strict_utf8: bool,
) -> InstructionResult {
    let client = match reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(5))
        .timeout(Duration::from_millis(timeout_ms.clamp(1_000, 120_000)))
        .no_proxy() // local systems are never reached through a proxy
        .redirect(reqwest::redirect::Policy::none()) // redirects cannot escape the approved target
        .build()
    {
        Ok(c) => c,
        Err(e) => return InstructionResult::fail("http_error", false, e.to_string()),
    };
    let path = if path.starts_with('/') { path.to_string() } else { format!("/{path}") };
    let host_part = if host.contains(':') { format!("[{host}]") } else { host.to_string() };
    let url = format!("http://{host_part}:{port}{path}");
    let mut req = if method.eq_ignore_ascii_case("GET") { client.get(&url) } else { client.post(&url) };
    if let Some(ct) = content_type {
        req = req.header("content-type", ct);
    }
    if let Some(b) = body {
        req = req.body(b.to_string());
    }
    match req.send().await {
        Ok(mut res) => {
            let status = res.status().as_u16();
            let max_response = if strict_utf8 { 2_000_000 } else { 2 * 1024 * 1024 };
            let mut bytes = Vec::new();
            loop {
                match res.chunk().await {
                    Ok(Some(chunk)) if bytes.len() + chunk.len() <= max_response => bytes.extend_from_slice(&chunk),
                    Ok(Some(_)) => return InstructionResult::fail("response_too_large", false, "ERP response exceeds 2 MB; narrow the collection"),
                    Ok(None) => break,
                    Err(_) => return InstructionResult::fail("response_incomplete", false, "ERP response interrupted; reconcile before retrying a write"),
                }
            }
            let text = if strict_utf8 {
                match String::from_utf8(bytes) {
                    Ok(text) => text,
                    Err(_) => return InstructionResult::fail("malformed", false, "Invalid Tally research response encoding"),
                }
            } else {
                String::from_utf8_lossy(&bytes).into_owned()
            };
            InstructionResult {
                ok: (200..300).contains(&status),
                code: (!(200..300).contains(&status)).then(|| "http_error".to_string()),
                status: Some(status),
                body: Some(text),
                ..Default::default()
            }
        }
        // Couldn't connect at all: nothing reached the ERP, safe to retry.
        Err(e) if e.is_connect() => InstructionResult::fail("connect_refused", true, format!("{host}:{port} refused the connection")),
        // Timed out after sending: the ERP may have processed it, so never auto-retry.
        Err(e) if e.is_timeout() => {
            InstructionResult::fail("timeout", false, format!("no reply from {host}:{port} within {timeout_ms} ms"))
        }
        Err(e) => InstructionResult::fail("http_error", false, e.to_string()),
    }
}

fn approved_folder(cfg: &LocalConfig, which: &str) -> Result<PathBuf, InstructionResult> {
    let Some(path) = cfg.folder(which) else {
        return Err(InstructionResult::fail("folder_missing", false, format!("no {which} folder configured")));
    };
    if !cfg.folder_approved(&path) {
        return Err(InstructionResult::fail("not_permitted", false, format!("{path} has not been approved on this computer")));
    }
    Ok(PathBuf::from(path))
}

/// File names only: no separators, no "..", no drive prefixes.
fn safe_file_name(name: &str) -> Option<String> {
    let p = Path::new(name);
    let mut comps = p.components();
    match (comps.next(), comps.next()) {
        (Some(Component::Normal(n)), None) => {
            let s = n.to_str()?.to_string();
            (!s.is_empty() && s.len() <= 120 && !s.starts_with('.') && !s.contains(['\\', '/', ':'])).then_some(s)
        }
        _ => None,
    }
}

async fn list(dir: &Path, pattern: Option<&str>) -> std::io::Result<Vec<FileInfo>> {
    let mut out = Vec::new();
    let mut rd = tokio::fs::read_dir(dir).await?;
    while let Some(entry) = rd.next_entry().await? {
        let meta = entry.metadata().await?;
        if !meta.is_file() {
            continue;
        }
        let name = entry.file_name().to_string_lossy().to_string();
        if name.starts_with('.') || pattern.map(|p| !name.to_lowercase().contains(&p.to_lowercase())).unwrap_or(false) {
            continue;
        }
        let modified = meta.modified().ok().and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map(|d| d.as_secs()).unwrap_or(0);
        out.push(FileInfo { name, size: meta.len(), modified_at: modified.to_string() });
        if out.len() >= 500 {
            break;
        }
    }
    Ok(out)
}
