//! Same bounded, data-only protocol as lib/bridge/document-layout.ts.
use serde::{Deserialize, Serialize};
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Document {
    pub version: u32,
    pub paper: String,
    pub title: String,
    pub lines: Vec<String>,
    pub qr: Option<Vec<Vec<bool>>>,
}
impl Document {
    /// Use the driver-rendered path for document tests on both old and new
    /// servers. Modern Windows drivers do not accept spooler TEXT payloads.
    pub fn printer_test(business: &str, printer: &str) -> Self {
        Self { version: 1, paper: "A4".into(), title: "Threadflo Bridge printer test".into(),
            lines: vec![business.into(), format!("Printer: {printer}"), "Amount: ₹210.00".into(), "हिन्दी पाठ".into(),
                "One-page document test. Verify the PDF or physical output before repeating.".into()], qr: None }
    }
    pub fn validate(&self) -> Result<(), String> {
        if self.version != 1 || !["A4", "A5"].contains(&self.paper.as_str()) || self.title.trim().is_empty()
            || self.title.len() > 800 || self.lines.is_empty() || self.lines.len() > 1200
            || self.lines.iter().any(|l| l.chars().count() > 2000 || l.chars().any(|c| c.is_control() && !['\t','\n','\r'].contains(&c)))
            || serde_json::to_vec(self).map_err(|e| e.to_string())?.len() > 800_000 {
            return Err("Invalid or oversized document".into());
        }
        if let Some(qr) = &self.qr {
            if !(21..=177).contains(&qr.len()) || qr.iter().any(|r| r.len() != qr.len()) { return Err("Invalid QR matrix".into()); }
        }
        Ok(())
    }
}
#[cfg(test)] mod tests {
    use super::*;
    #[test] fn printer_test_is_a_bounded_driver_document() {
        let d=Document::printer_test("Fixture business", "Microsoft Print to PDF");
        assert!(d.validate().is_ok()); assert_eq!(d.paper,"A4");
        assert!(d.lines.contains(&"Amount: ₹210.00".into()));
        assert!(d.lines.contains(&"हिन्दी पाठ".into()));
    }
    #[test] fn rejects_unbounded_documents() {
        let mut d = Document { version:1, paper:"A5".into(), title:"Job slip".into(), lines:vec!["Pink textile — 12 pcs".into()], qr:None };
        assert!(d.validate().is_ok());
        d.paper = "arbitrary".into(); assert!(d.validate().is_err()); d.paper = "A4".into();
        d.lines = vec!["x".repeat(2001)]; assert!(d.validate().is_err());
        d.lines = vec!["ok".into()]; d.qr = Some(vec![vec![true];21]); assert!(d.validate().is_err());
    }
}
