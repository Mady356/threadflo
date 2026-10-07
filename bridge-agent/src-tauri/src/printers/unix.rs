//! macOS and Linux: CUPS command-line tools that ship with the OS.

use std::io::Write;
use std::process::{Command, Stdio};

use super::{DataType, PrintError};
use crate::model::DiscoveredPrinter;

pub fn discover() -> Vec<DiscoveredPrinter> {
    let default =
        Command::new("lpstat").arg("-d").output().ok().map(|o| String::from_utf8_lossy(&o.stdout).to_string()).unwrap_or_default();
    let default_name = default.split(':').nth(1).map(|s| s.trim().to_string());
    let Ok(out) = Command::new("lpstat").arg("-p").output() else { return Vec::new() };
    String::from_utf8_lossy(&out.stdout)
        .lines()
        .filter_map(|line| {
            // "printer Zebra_ZD421 is idle.  enabled since …" / "printer X disabled since …"
            let rest = line.strip_prefix("printer ")?;
            let name = rest.split_whitespace().next()?.to_string();
            let status = if rest.contains("disabled") { "offline" } else { "online" };
            Some(DiscoveredPrinter {
                is_default: default_name.as_deref() == Some(name.as_str()),
                system_name: name,
                driver: None,
                port: None,
                status,
            })
        })
        .collect()
}

pub fn print(system_name: &str, document: &str, bytes: &[u8], data_type: DataType) -> Result<(), PrintError> {
    let mut cmd = Command::new("lp");
    cmd.args(["-d", system_name, "-t", document]);
    if matches!(data_type, DataType::Raw) {
        cmd.args(["-o", "raw"]);
    }
    let mut child = cmd
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| PrintError { code: "spooler_error", detail: e.to_string() })?;
    child
        .stdin
        .take()
        .map(|mut s| s.write_all(bytes))
        .transpose()
        .map_err(|e| PrintError { code: "spooler_error", detail: e.to_string() })?;
    let out = child.wait_with_output().map_err(|e| PrintError { code: "spooler_error", detail: e.to_string() })?;
    if out.status.success() {
        Ok(())
    } else {
        Err(PrintError { code: "printer_error", detail: String::from_utf8_lossy(&out.stderr).trim().to_string() })
    }
}
