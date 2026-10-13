//! Printer discovery and raw printing through the operating system.
//! Users never enter drivers or ports: Bridge uses the printers the OS already has.

#[cfg(windows)]
mod windows;
#[cfg(windows)]
use windows as platform;

#[cfg(not(windows))]
mod unix;
#[cfg(not(windows))]
use unix as platform;

use crate::model::DiscoveredPrinter;

#[derive(Debug)]
pub struct PrintError {
    /// printer_not_found | printer_offline | printer_error | spooler_error
    pub code: &'static str,
    pub detail: String,
}

impl std::fmt::Display for PrintError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{}: {}", self.code, self.detail)
    }
}

/// How the bytes should be handed to the spooler.
#[derive(Clone, Copy, Debug)]
pub enum DataType {
    /// Printer language passed through untouched (ZPL, TSPL, ESC/POS).
    Raw,
    /// Plain text rendered by the driver (document printer test pages).
    Text,
}

pub fn discover() -> Vec<DiscoveredPrinter> {
    platform::discover()
}

pub fn print_document(name: &str, document: &crate::engine::document::Document) -> Result<(), PrintError> {
    document.validate().map_err(|detail| PrintError { code: "invalid_document", detail })?;
    #[cfg(windows)] { platform::print_document(name, document) }
    #[cfg(not(windows))] { let _ = name; Err(PrintError { code: "not_supported", detail: "Operational document printing requires the Windows desktop helper.".into() }) }
}

/// Blocking: call from a blocking thread.
pub fn print(system_name: &str, document: &str, bytes: &[u8], data_type: DataType) -> Result<(), PrintError> {
    if !discover().iter().any(|p| p.system_name == system_name) {
        return Err(PrintError { code: "printer_not_found", detail: format!("'{system_name}' is not installed on this computer") });
    }
    platform::print(system_name, document, bytes, data_type)
}
