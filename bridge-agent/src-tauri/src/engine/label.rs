//! Turns a Threadflo label template plus the label values Threadflo sent into
//! printer commands. Mirrors the element model in lib/bridge/labels.ts.
//!
//! - ZPL  for Zebra printers
//! - TSPL for TSC and most Indian barcode printers (TVS, Honeywell-TSPL mode …)
//!
//! Output is split into batches so the agent can report progress and stop
//! between batches when a job is cancelled. `start_at` skips labels already
//! printed by an earlier, interrupted attempt — the person chose "print the rest".

use std::collections::BTreeMap;

pub type Fields = BTreeMap<String, String>;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Language {
    Zpl,
    Tspl,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Align {
    Left,
    Center,
    Right,
}

#[derive(Debug, Clone, PartialEq)]
pub enum Element {
    Barcode { x: f64, y: f64, w: f64, h: f64, field: String, ean13: bool, show_text: bool },
    Qr { x: f64, y: f64, size: f64, field: String },
    Text { x: f64, y: f64, w: f64, font_size: f64, bold: bool, align: Align, field: String, text: String },
    Line { x: f64, y: f64, w: f64, h: f64 },
}

#[derive(Debug, Clone, PartialEq)]
pub struct Template {
    pub width_mm: f64,
    pub height_mm: f64,
    pub gap_mm: f64,
    pub elements: Vec<Element>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct LabelRow {
    pub copies: u32,
    pub fields: Fields,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Batch {
    pub bytes: Vec<u8>,
    /// Labels this batch prints.
    pub labels: u32,
}

const CAP: f64 = 0.72; // cap height as a fraction of the font cell
const BARCODE_TEXT_MM: f64 = 2.6;

fn dots(mm: f64, dpi: u32) -> i64 {
    (mm * dpi as f64 / 25.4).round() as i64
}

/// Characters the built-in printer fonts don't have.
fn printable(s: &str) -> String {
    s.replace('₹', "Rs.").replace(['\r', '\n', '\t'], " ")
}

fn value(field: &str, text: &str, fields: &Fields) -> String {
    if field == "text" {
        return printable(text);
    }
    match fields.get(field) {
        Some(v) if !v.is_empty() => printable(&format!("{text}{v}")),
        _ => String::new(),
    }
}

fn code_value(field: &str, fields: &Fields) -> String {
    printable(fields.get(field).map(String::as_str).unwrap_or(""))
}

/// Digits for an EAN-13 (12 data digits; the printer adds the check digit), or None.
fn ean13_data(v: &str) -> Option<String> {
    let d: String = v.chars().filter(|c| !c.is_whitespace()).collect();
    if (d.len() == 12 || d.len() == 13) && d.chars().all(|c| c.is_ascii_digit()) {
        Some(d[..12].to_string())
    } else {
        None
    }
}

fn qr_modules(len: usize) -> i64 {
    match len {
        0..=14 => 21,
        15..=26 => 25,
        27..=42 => 29,
        43..=62 => 33,
        63..=84 => 37,
        _ => 41,
    }
}

// ---------------------------------------------------------------------------
// ZPL
// ---------------------------------------------------------------------------

/// ^FH field-data escaping: control characters of ZPL itself become _XX hex.
fn zpl_escape(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for c in s.chars() {
        match c {
            '^' => out.push_str("_5E"),
            '~' => out.push_str("_7E"),
            '_' => out.push_str("_5F"),
            c if (c as u32) < 0x20 => {}
            c => out.push(c),
        }
    }
    out
}

fn zpl_label(t: &Template, fields: &Fields, dpi: u32, copies: u32) -> String {
    let d = |mm: f64| dots(mm, dpi);
    let mut z = String::new();
    z.push_str("^XA^CI28");
    z.push_str(&format!("^PW{}^LL{}^LH0,0", d(t.width_mm), d(t.height_mm)));
    for el in &t.elements {
        match el {
            Element::Text { x, y, w, font_size, bold, align, field, text } => {
                let v = value(field, text, fields);
                if v.is_empty() {
                    continue;
                }
                let h = d(font_size / CAP).max(10);
                let fb = match align {
                    Align::Left => 'L',
                    Align::Center => 'C',
                    Align::Right => 'R',
                };
                let passes: &[i64] = if *bold { &[0, 1] } else { &[0] };
                for dx in passes {
                    z.push_str(&format!(
                        "^FO{},{}^A0N,{},{}^FB{},1,0,{},0^FH_^FD{}^FS",
                        d(*x) + dx,
                        d(*y),
                        h,
                        (h as f64 * 0.9).round() as i64,
                        d(*w),
                        fb,
                        zpl_escape(&v)
                    ));
                }
            }
            Element::Barcode { x, y, w, h, field, ean13, show_text } => {
                let v = code_value(field, fields);
                if v.is_empty() {
                    continue;
                }
                let bar_h = d(if *show_text { (h - BARCODE_TEXT_MM).max(2.0) } else { *h }).max(10);
                let hr = if *show_text { 'Y' } else { 'N' };
                if let (true, Some(data)) = (*ean13, ean13_data(&v)) {
                    let module = (d(*w) / 95).max(1);
                    z.push_str(&format!("^FO{},{}^BY{},2,{}^BEN,{},{},N^FD{}^FS", d(*x), d(*y), module, bar_h, bar_h, hr, data));
                } else {
                    // Code 128 subset B: 11 modules per character + start + check, 13 for stop.
                    let modules = 11 * (v.chars().count() as i64 + 2) + 13;
                    let module = (d(*w) / modules).clamp(1, 10);
                    z.push_str(&format!(
                        "^FO{},{}^BY{},3,{}^BCN,{},{},N,N^FH_^FD{}^FS",
                        d(*x),
                        d(*y),
                        module,
                        bar_h,
                        bar_h,
                        hr,
                        zpl_escape(&v)
                    ));
                }
            }
            Element::Qr { x, y, size, field } => {
                let v = code_value(field, fields);
                if v.is_empty() {
                    continue;
                }
                let mag = (d(*size) / qr_modules(v.len())).clamp(1, 10);
                z.push_str(&format!("^FO{},{}^BQN,2,{}^FH_^FDMA,{}^FS", d(*x), d(*y), mag, zpl_escape(&v)));
            }
            Element::Line { x, y, w, h } => {
                let (wd, hd) = (d(*w).max(1), d(*h).max(1));
                z.push_str(&format!("^FO{},{}^GB{},{},{}^FS", d(*x), d(*y), wd, hd, wd.min(hd)));
            }
        }
    }
    z.push_str(&format!("^PQ{},0,1,Y^XZ\n", copies.max(1)));
    z
}

// ---------------------------------------------------------------------------
// TSPL
// ---------------------------------------------------------------------------

fn tspl_quote(s: &str) -> String {
    format!("\"{}\"", s.replace('"', "\\[\"]"))
}

fn tspl_label(t: &Template, fields: &Fields, dpi: u32, copies: u32) -> String {
    let d = |mm: f64| dots(mm, dpi);
    let mut s = String::new();
    s.push_str(&format!(
        "SIZE {:.1} mm,{:.1} mm\r\nGAP {:.1} mm,0 mm\r\nDIRECTION 1\r\nREFERENCE 0,0\r\nCLS\r\n",
        t.width_mm, t.height_mm, t.gap_mm
    ));
    for el in &t.elements {
        match el {
            Element::Text { x, y, w, font_size, align, field, text, .. } => {
                let v = value(field, text, fields);
                if v.is_empty() {
                    continue;
                }
                // Font "0" is the scalable built-in font; size is in points.
                let pts = ((font_size / CAP) * 72.0 / 25.4).round().max(4.0) as i64;
                let (ax, code) = match align {
                    Align::Left => (d(*x), 1),
                    Align::Center => (d(x + w / 2.0), 2),
                    Align::Right => (d(x + w), 3),
                };
                s.push_str(&format!("TEXT {},{},\"0\",0,{},{},{},{}\r\n", ax, d(*y), pts, pts, code, tspl_quote(&v)));
            }
            Element::Barcode { x, y, w, h, field, ean13, show_text } => {
                let v = code_value(field, fields);
                if v.is_empty() {
                    continue;
                }
                let bar_h = d(if *show_text { (h - BARCODE_TEXT_MM).max(2.0) } else { *h }).max(10);
                let readable = if *show_text { 2 } else { 0 };
                if let (true, Some(data)) = (*ean13, ean13_data(&v)) {
                    let module = (d(*w) / 95).max(1);
                    s.push_str(&format!(
                        "BARCODE {},{},\"EAN13\",{},{},0,{},{},{}\r\n",
                        d(*x),
                        d(*y),
                        bar_h,
                        readable,
                        module,
                        module,
                        tspl_quote(&data)
                    ));
                } else {
                    let modules = 11 * (v.chars().count() as i64 + 2) + 13;
                    let module = (d(*w) / modules).clamp(1, 10);
                    s.push_str(&format!(
                        "BARCODE {},{},\"128\",{},{},0,{},{},{}\r\n",
                        d(*x),
                        d(*y),
                        bar_h,
                        readable,
                        module,
                        module,
                        tspl_quote(&v)
                    ));
                }
            }
            Element::Qr { x, y, size, field } => {
                let v = code_value(field, fields);
                if v.is_empty() {
                    continue;
                }
                let cell = (d(*size) / qr_modules(v.len())).clamp(1, 10);
                s.push_str(&format!("QRCODE {},{},M,{},A,0,{}\r\n", d(*x), d(*y), cell, tspl_quote(&v)));
            }
            Element::Line { x, y, w, h } => {
                s.push_str(&format!("BAR {},{},{},{}\r\n", d(*x), d(*y), d(*w).max(1), d(*h).max(1)));
            }
        }
    }
    s.push_str(&format!("PRINT 1,{}\r\n", copies.max(1)));
    s
}

/// Renders rows (each printed `copies` times) into batches of at most
/// `batch_size` labels, skipping the first `start_at` labels.
pub fn render(lang: Language, dpi: u32, template: &Template, rows: &[LabelRow], start_at: u32, batch_size: u32) -> Vec<Batch> {
    let batch_size = batch_size.max(1);
    let mut skip = start_at;
    let mut batches: Vec<Batch> = Vec::new();
    let mut current = Batch { bytes: Vec::new(), labels: 0 };
    for row in rows {
        let mut remaining = row.copies;
        if skip >= remaining {
            skip -= remaining;
            continue;
        }
        remaining -= skip;
        skip = 0;
        while remaining > 0 {
            let room = batch_size - current.labels;
            let take = remaining.min(room);
            let chunk = match lang {
                Language::Zpl => zpl_label(template, &row.fields, dpi, take),
                Language::Tspl => tspl_label(template, &row.fields, dpi, take),
            };
            current.bytes.extend_from_slice(chunk.as_bytes());
            current.labels += take;
            remaining -= take;
            if current.labels == batch_size {
                batches.push(std::mem::replace(&mut current, Batch { bytes: Vec::new(), labels: 0 }));
            }
        }
    }
    if current.labels > 0 {
        batches.push(current);
    }
    batches
}

pub fn total_labels(rows: &[LabelRow]) -> u32 {
    rows.iter().map(|r| r.copies).sum()
}

/// Plain test page for receipt printers (ESC/POS).
pub fn escpos_test_page(business: &str, printer: &str) -> Vec<u8> {
    let mut b: Vec<u8> = vec![0x1B, 0x40, 0x1B, 0x61, 0x01, 0x1B, 0x45, 0x01];
    b.extend_from_slice(printable(business).as_bytes());
    b.extend_from_slice(&[0x0A, 0x1B, 0x45, 0x00]);
    b.extend_from_slice(b"Threadflo Bridge test print\n");
    b.extend_from_slice(printable(printer).as_bytes());
    b.extend_from_slice(b"\n\n\n\n");
    b.extend_from_slice(&[0x1D, 0x56, 0x42, 0x00]);
    b
}

/// Plain text test page for document printers (sent with the TEXT datatype).
pub fn text_test_page(business: &str, printer: &str) -> Vec<u8> {
    format!(
        "{}\r\n\r\nThreadflo Bridge test print\r\nPrinter: {}\r\n\r\nIf you can read this, Bridge can print to this printer.\r\n\x0c",
        printable(business),
        printable(printer)
    )
    .into_bytes()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn product_template() -> Template {
        Template {
            width_mm: 50.0,
            height_mm: 30.0,
            gap_mm: 3.0,
            elements: vec![
                Element::Text {
                    x: 2.5,
                    y: 1.6,
                    w: 45.0,
                    font_size: 2.4,
                    bold: true,
                    align: Align::Left,
                    field: "item_name".into(),
                    text: String::new(),
                },
                Element::Text {
                    x: 28.5,
                    y: 5.4,
                    w: 19.0,
                    font_size: 2.0,
                    bold: true,
                    align: Align::Right,
                    field: "mrp".into(),
                    text: "MRP ".into(),
                },
                Element::Text {
                    x: 2.5,
                    y: 5.4,
                    w: 26.0,
                    font_size: 2.0,
                    bold: false,
                    align: Align::Left,
                    field: "colour".into(),
                    text: String::new(),
                },
                Element::Barcode { x: 2.5, y: 9.2, w: 45.0, h: 13.0, field: "barcode".into(), ean13: false, show_text: true },
                Element::Qr { x: 40.0, y: 22.0, size: 7.0, field: "product_id".into() },
                Element::Line { x: 2.5, y: 8.5, w: 45.0, h: 0.3 },
            ],
        }
    }

    fn fields() -> Fields {
        let mut f = Fields::new();
        f.insert("item_name".into(), "Cotton Kurta ^ \"Indigo\"".into());
        f.insert("mrp".into(), "₹1,499".into());
        f.insert("barcode".into(), "8901234567890".into());
        f.insert("product_id".into(), "TF-00412".into());
        f
    }

    #[test]
    fn zpl_basics() {
        let rows = vec![LabelRow { copies: 3, fields: fields() }];
        let out = render(Language::Zpl, 203, &product_template(), &rows, 0, 50);
        assert_eq!(out.len(), 1);
        let z = String::from_utf8(out[0].bytes.clone()).unwrap();
        assert!(z.starts_with("^XA^CI28^PW400^LL240"), "{z}");
        assert!(z.contains("_5E"), "caret escaped");
        assert!(z.contains("Rs.1,499"), "rupee transliterated");
        assert!(!z.contains('₹'));
        assert!(z.contains("^BCN"), "code 128");
        assert!(z.contains("^BQN,2,"), "qr");
        assert!(z.contains("^GB360,2,2"), "line");
        assert!(z.ends_with("^PQ3,0,1,Y^XZ\n"));
        // Empty field (colour) is skipped rather than printing a blank box.
        assert_eq!(z.matches("^A0N").count(), 4, "item name and MRP, each printed twice for bold; empty colour skipped");
    }

    #[test]
    fn zpl_300dpi_and_ean() {
        let mut t = product_template();
        t.elements = vec![Element::Barcode { x: 0.0, y: 0.0, w: 40.0, h: 10.0, field: "barcode".into(), ean13: true, show_text: false }];
        let out = render(Language::Zpl, 300, &t, &[LabelRow { copies: 1, fields: fields() }], 0, 10);
        let z = String::from_utf8(out[0].bytes.clone()).unwrap();
        assert!(z.contains("^PW591"));
        assert!(z.contains("^BEN,118,N,N^FD890123456789^FS"), "{z}");
    }

    #[test]
    fn tspl_basics() {
        let out = render(Language::Tspl, 203, &product_template(), &[LabelRow { copies: 2, fields: fields() }], 0, 50);
        let s = String::from_utf8(out[0].bytes.clone()).unwrap();
        assert!(s.starts_with("SIZE 50.0 mm,30.0 mm\r\nGAP 3.0 mm,0 mm\r\n"));
        assert!(s.contains("BARCODE 20,74,\"128\",83,2,0,2,2,"), "{s}");
        assert!(s.contains("\\[\"]Indigo\\[\"]"), "quotes escaped");
        assert!(s.contains("TEXT 380,43,\"0\",0,8,8,3,\"MRP Rs.1,499\""), "right aligned at right edge: {s}");
        assert!(s.ends_with("PRINT 1,2\r\n"));
    }

    #[test]
    fn batches_and_resume() {
        let rows = vec![LabelRow { copies: 30, fields: fields() }, LabelRow { copies: 45, fields: fields() }];
        let all = render(Language::Zpl, 203, &product_template(), &rows, 0, 20);
        assert_eq!(all.iter().map(|b| b.labels).collect::<Vec<_>>(), vec![20, 20, 20, 15]);
        assert_eq!(all.iter().map(|b| b.labels).sum::<u32>(), total_labels(&rows));
        // Resume after 33 labels: the rest of row 2 only.
        let rest = render(Language::Zpl, 203, &product_template(), &rows, 33, 20);
        assert_eq!(rest.iter().map(|b| b.labels).sum::<u32>(), 42);
        let first = String::from_utf8(rest[0].bytes.clone()).unwrap();
        assert!(first.ends_with("^PQ20,0,1,Y^XZ\n"));
        assert!(render(Language::Zpl, 203, &product_template(), &rows, 75, 20).is_empty());
    }

    #[test]
    fn test_pages() {
        let p = escpos_test_page("Palki", "EPSON TM-T82");
        assert_eq!(&p[..2], &[0x1B, 0x40]);
        assert_eq!(&p[p.len() - 4..], &[0x1D, 0x56, 0x42, 0x00]);
        assert!(String::from_utf8_lossy(&text_test_page("₹ Shop", "HP")).contains("Rs. Shop"));
    }
}
