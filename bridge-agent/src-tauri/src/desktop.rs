//! Electron's private stdio sidecar. No listening socket and no arbitrary RPC.
use std::io::{BufRead, Read, Write};
use std::path::PathBuf;
use serde_json::{json, Value};
use crate::worker::{Agent, Hooks};

pub fn run() {
    let Some(dir) = std::env::args().nth(2).map(PathBuf::from) else { return; };
    if !dir.is_absolute() { return; }
    let _log = crate::logs::init(&dir);
    // OS secure-storage prompts must not block status IPC or the renderer.
    let ready = std::sync::Arc::new(std::sync::OnceLock::new());
    let init = ready.clone();
    std::thread::spawn(move || {
        let result = Agent::new(dir, Hooks { status: Box::new(|_| {}), autostart: Box::new(|_| None), notify: Box::new(|_, _| {}) });
        let value = match result {
            Ok(agent) => { agent.start(); Ok(agent) },
            Err(_) => Err("Secure storage or the local journal could not be opened. Close any older Bridge instance and check OS credential access.".to_string()),
        };
        let _ = init.set(value);
    });
    let permits = std::sync::Arc::new(tokio::sync::Semaphore::new(16));
    let mut stdin = std::io::stdin().lock();
    loop {
        let mut line = String::new();
        match stdin.by_ref().take(16_385).read_line(&mut line) { Ok(0) | Err(_) => break, _ => {} }
        if line.len() > 16_384 || !line.ends_with('\n') { break; }
        let Ok(request) = serde_json::from_str::<Value>(&line) else { break; };
        let Ok(permit) = permits.clone().try_acquire_owned() else { break; };
        let ready = ready.clone();
        tauri::async_runtime::spawn(async move {
            let _permit = permit;
            let result = match ready.get() {
                Some(Ok(agent)) => dispatch(agent, &request).await,
                Some(Err(error)) => Err(error.clone()),
                None if request["method"] == "status" => Ok(json!({"initializing":true,"paired":false,"online":false,"version":env!("CARGO_PKG_VERSION"),"printers":[],"lastError":"Waiting for operating-system secure storage. Check Keychain or Credential Manager access."})),
                None => Err("Bridge is still opening secure storage. Check the operating-system access prompt and retry.".into()),
            };
            let reply = match result { Ok(value) => json!({"id":request["id"],"result":value}), Err(error) => json!({"id":request["id"],"error":error}) };
            let mut output = std::io::stdout().lock();
            let _ = writeln!(output, "{}", reply);
            let _ = output.flush();
        });
    }
}

async fn dispatch(agent: &std::sync::Arc<Agent>, request: &Value) -> Result<Value, String> {
    let method = request["method"].as_str().unwrap_or("");
    let input = &request["input"];
    let text = |key: &str| -> Result<String, String> {
        let value = input[key].as_str().unwrap_or("").trim();
        if value.is_empty() || value.len() > 800 { Err("Invalid Bridge input".into()) } else { Ok(value.to_string()) }
    };
    match method {
        "status" => serde_json::to_value(agent.status()).map_err(|_| "Status unavailable".into()),
        "pair" => serde_json::to_value(agent.pair(&text("code")?, &text("name")?).await?).map_err(|_| "Pairing reply unavailable".into()),
        "unpair" => { agent.unpair().await; Ok(json!({"ok":true})) },
        "discover" => { agent.request_discovery(); Ok(json!({"ok":true})) },
        "workspace" => agent.cloud.desktop("read", &json!({})).await.map_err(|e| e.to_string()),
        "printLabelPage" => {
            let offset = text("offset")?;
            if offset.parse::<u32>().map_or(true, |n| n >= 20_000) { return Err("Invalid label offset".into()); }
            agent.cloud.desktop("printLabelPage", &json!({"id":text("id")?,"token":text("token")?,"offset":offset})).await.map_err(|e|e.to_string())
        },
        "reprintLabels" => {
            let selection = input["selection"].as_str().unwrap_or("");
            if selection.is_empty() || selection.len() > 5000 || selection.len()%2 != 0 || !selection.bytes().all(|b| b.is_ascii_hexdigit()) { return Err("Invalid label selection".into()); }
            agent.cloud.desktop("reprintLabels", &json!({"id":text("id")?,"token":text("token")?,"selection":selection})).await.map_err(|e|e.to_string())
        },
        "printQueue" => {
            let view = text("view")?;
            if !["pending", "history", "test"].contains(&view.as_str()) { return Err("Unsupported print view".into()); }
            agent.cloud.desktop("printQueue", &json!({"view":view,"cursor":text("cursor")?})).await.map_err(|e| e.to_string())
        },
        "printReview" => {
            let operation = text("operation")?;
            if !["printed", "missing", "closed", "retryAll", "retryRemaining"].contains(&operation.as_str()) { return Err("Unsupported print review".into()); }
            agent.cloud.desktop("printReview", &json!({"id":text("id")?,"token":text("token")?,"operation":operation})).await.map_err(|e| e.to_string())
        },
        "printerEdit" => {
            let field = text("field")?;
            if !["name", "purpose"].contains(&field.as_str()) { return Err("Unsupported printer field".into()); }
            agent.cloud.desktop("printerEdit", &json!({"id":text("id")?,"field":field,"value":text("value")?})).await.map_err(|e| e.to_string())
        },
        "zohoReview" => {
            let payload = input["payload"].as_str().unwrap_or("{}");
            if payload.len() > 6000 { return Err("Review payload too large".into()); }
            agent.cloud.desktop("zohoReview", &json!({"operation":text("operation")?,"payload":payload})).await.map_err(|e|e.to_string())
        },
        "tallyReview" => {
            let payload = input["payload"].as_str().unwrap_or("{}");
            if payload.len()>6000 { return Err("Review payload too large".into()); }
            agent.cloud.desktop("tallyReview", &json!({"id":text("id")?,"operation":text("operation")?,"payload":payload})).await.map_err(|e|e.to_string())
        },
        "printerAction" => {
            let operation = text("operation")?;
            if !["test", "remove"].contains(&operation.as_str()) { return Err("Unsupported printer action".into()); }
            agent.cloud.desktop("printerAction", &json!({"id":text("id")?,"operation":operation})).await.map_err(|e| e.to_string())
        },
        "disconnectErp" => agent.cloud.desktop("disconnectErp", &json!({"id":text("id")?})).await.map_err(|e| e.to_string()),
        "addPrinter" => {
            let name = text("systemName")?;
            if !agent.status().printers.iter().any(|p| p.system_name == name) { return Err("Printer no longer installed".into()); }
            let purpose = text("purpose")?;
            if !["labels", "documents"].contains(&purpose.as_str()) { return Err("Invalid printer purpose".into()); }
            agent.cloud.desktop("addPrinter", &json!({"systemName":name,"purpose":purpose})).await.map_err(|e| e.to_string())
        },
        "tallyDiscover" => {
            // Fixed read-only XML to loopback. Renderer cannot supply a host, port,
            // path, HTTP method or XML. The existing bounded transport is reused.
            let body = "<ENVELOPE><HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST><TYPE>Collection</TYPE><ID>Threadflo Companies</ID></HEADER><BODY><DESC><STATICVARIABLES><SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT></STATICVARIABLES><TDL><TDLMESSAGE><COLLECTION NAME=\"Threadflo Companies\"><TYPE>Company</TYPE><FETCH>NAME,GUID,STARTINGFROM</FETCH></COLLECTION></TDLMESSAGE></TDL></DESC></BODY></ENVELOPE>";
            let result = crate::erp::local_http("127.0.0.1", 9000, "POST", "/", Some("text/xml"), Some(body), 8_000).await;
            if !result.ok { return Err("TallyPrime was not found. Open TallyPrime and enable its HTTP service on port 9000.".into()); }
            let xml = result.body.unwrap_or_default();
            if xml.to_uppercase().contains("<!DOCTYPE") || xml.to_uppercase().contains("<!ENTITY") { return Err("Unsafe Tally response".into()); }
            Ok(json!({"xml":xml}))
        },
        "tallyConnect" => agent.cloud.desktop("tallyConnect", &json!({"company":text("company")?,"companyGuid":text("companyGuid")?})).await.map_err(|e| e.to_string()),
        _ => Err("Unsupported Bridge action".into()),
    }
}
