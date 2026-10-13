//! Windows: discovery through WMI (via PowerShell, no console window) and raw
//! printing through the print spooler (winspool.drv), the same path Zebra and
//! TSC's own utilities use.

use std::ffi::c_void;
use std::os::windows::process::CommandExt;
use std::process::Command;
use std::io::Write;
use std::process::Stdio;

use super::{DataType, PrintError};
use crate::model::DiscoveredPrinter;

const CREATE_NO_WINDOW: u32 = 0x0800_0000;

#[repr(C)]
#[allow(non_snake_case)]
struct DOC_INFO_1W {
    pDocName: *const u16,
    pOutputFile: *const u16,
    pDatatype: *const u16,
}

#[link(name = "winspool")]
extern "system" {
    fn OpenPrinterW(name: *const u16, handle: *mut isize, defaults: *const c_void) -> i32;
    fn StartDocPrinterW(handle: isize, level: u32, info: *const DOC_INFO_1W) -> u32;
    fn StartPagePrinter(handle: isize) -> i32;
    fn WritePrinter(handle: isize, buf: *const c_void, len: u32, written: *mut u32) -> i32;
    fn EndPagePrinter(handle: isize) -> i32;
    fn EndDocPrinter(handle: isize) -> i32;
    fn ClosePrinter(handle: isize) -> i32;
}

fn wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(std::iter::once(0)).collect()
}

fn last_error() -> String {
    std::io::Error::last_os_error().to_string()
}

pub fn print_document(name: &str, document: &crate::engine::document::Document) -> Result<(), PrintError> {
    let run = || -> anyhow::Result<()> {
        let mut child = Command::new("powershell.exe")
            .args(["-NoProfile", "-NonInteractive", "-Command", include_str!("document.ps1")])
            .creation_flags(CREATE_NO_WINDOW).stdin(Stdio::piped()).stdout(Stdio::null()).stderr(Stdio::null()).spawn()?;
        let body = serde_json::to_vec(&serde_json::json!({"printer":name,"document":document}))?;
        let written = child.stdin.take().ok_or_else(|| anyhow::anyhow!("Print channel unavailable"))?.write_all(&body);
        if written.is_err() { let _ = child.kill(); let _ = child.wait(); anyhow::bail!("Print input failed; inspect spooler before retrying"); }
        let started = std::time::Instant::now();
        loop {
            if let Some(status) = child.try_wait()? {
                if status.success() { return Ok(()); }
                anyhow::bail!("Windows document printing failed; check paper size, driver and spooler before retrying");
            }
            if started.elapsed() > std::time::Duration::from_secs(90) {
                let _ = child.kill(); let _ = child.wait();
                anyhow::bail!("Document submission timed out; inspect spooler before retrying");
            }
            std::thread::sleep(std::time::Duration::from_millis(100));
        }
    };
    run().map_err(|e| PrintError { code: "submission_uncertain", detail: e.to_string() })
}

pub fn print(system_name: &str, document: &str, bytes: &[u8], data_type: DataType) -> Result<(), PrintError> {
    let name = wide(system_name);
    let doc = wide(document);
    let dtype = wide(match data_type {
        DataType::Raw => "RAW",
        DataType::Text => "TEXT",
    });
    let mut handle: isize = 0;
    // SAFETY: all pointers come from live, NUL-terminated Vec<u16> buffers or
    // the caller's byte slice, and the handle is closed on every path.
    unsafe {
        if OpenPrinterW(name.as_ptr(), &mut handle, std::ptr::null()) == 0 {
            return Err(PrintError { code: "printer_not_found", detail: last_error() });
        }
        let info = DOC_INFO_1W { pDocName: doc.as_ptr(), pOutputFile: std::ptr::null(), pDatatype: dtype.as_ptr() };
        if StartDocPrinterW(handle, 1, &info) == 0 {
            let detail = last_error();
            ClosePrinter(handle);
            return Err(PrintError { code: "spooler_error", detail });
        }
        let mut written = 0u32;
        let ok = StartPagePrinter(handle) != 0
            && WritePrinter(handle, bytes.as_ptr() as *const c_void, bytes.len() as u32, &mut written) != 0
            && written as usize == bytes.len();
        let detail = if ok { String::new() } else { last_error() };
        EndPagePrinter(handle);
        EndDocPrinter(handle);
        ClosePrinter(handle);
        if ok {
            Ok(())
        } else {
            Err(PrintError { code: "printer_error", detail })
        }
    }
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "PascalCase")]
struct WmiPrinter {
    name: String,
    driver_name: Option<String>,
    port_name: Option<String>,
    default: Option<bool>,
    work_offline: Option<bool>,
    printer_status: Option<u32>,
}

pub fn discover() -> Vec<DiscoveredPrinter> {
    let script = "Get-CimInstance Win32_Printer | Select-Object Name,DriverName,PortName,Default,WorkOffline,PrinterStatus | ConvertTo-Json -Compress";
    let output = Command::new("powershell.exe")
        .args(["-NoProfile", "-NonInteractive", "-Command", script])
        .creation_flags(CREATE_NO_WINDOW)
        .output();
    let Ok(out) = output else { return Vec::new() };
    let text = String::from_utf8_lossy(&out.stdout);
    let text = text.trim();
    if text.is_empty() {
        return Vec::new();
    }
    // A single printer comes back as an object, several as an array.
    let list: Vec<WmiPrinter> = serde_json::from_str::<Vec<WmiPrinter>>(text)
        .or_else(|_| serde_json::from_str::<WmiPrinter>(text).map(|p| vec![p]))
        .unwrap_or_default();
    list.into_iter()
        .map(|p| DiscoveredPrinter {
            status: match (p.work_offline.unwrap_or(false), p.printer_status.unwrap_or(2)) {
                (true, _) | (_, 7) => "offline",
                (_, 1) => "error",
                _ => "online",
            },
            system_name: p.name,
            driver: p.driver_name,
            port: p.port_name,
            is_default: p.default.unwrap_or(false),
        })
        .collect()
}
