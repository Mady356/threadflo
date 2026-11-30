//! The research protocol carries structured reads. This module is the only
//! producer of XML within the native research path.
use crate::config::LocalConfig;
use crate::erp::{research_http, tally_health};
use crate::model::{ErpTarget, InstructionResult};
use serde::Deserialize;

#[derive(Deserialize)]
pub struct Poll {
    pub task: Option<Claim>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Claim {
    pub job_id: String,
    pub lease: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Export {
    pub connection_id: String,
    pub company: String,
    pub company_guid: String,
    pub spec: Spec,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Spec {
    kind: String,
    dataset: String,
    from: u32,
    to: u32,
    as_of: String,
    parent_id: Option<String>,
}

type Failure = &'static str;
const MISMATCH: Failure = "tally_company_mismatch";

fn is_guid(value: &str) -> bool {
    (1..=100).contains(&value.len()) && value.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
}

fn xml_text(value: &str) -> String {
    value.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;").replace('"', "&quot;")
}

fn export_xml(spec: &Spec, company: &str, guid: &str) -> Result<String, Failure> {
    let invalid = "invalid_reply";
    if !is_guid(guid) || company.trim().is_empty() || company.len() > 2000 || company.chars().any(char::is_control) {
        return Err(invalid);
    }
    let (object, methods) = match spec.dataset.as_str() {
        "company" => ("Company", "NAME,GUID,MASTERID,ALTERID,MAILINGNAME,ADDRESS.*,STATENAME,COUNTRYNAME,PINCODE,PHONENUMBER,EMAIL,GSTREGISTRATIONNUMBER,INCOMETAXNUMBER,STARTINGFROM,BOOKSFROM,GSTREGISTRATIONDETAILS.*"),
        "ledgers" => ("Ledger", "*,NAME,PARENT,OPENINGBALANCE,CLOSINGBALANCE,ADDRESS.*,GSTREGDETAILS.*,BILLALLOCATIONS.*"),
        "items" => ("StockItem", "*,NAME,PARENT,BASEUNITS,ADDITIONALUNITS,CONVERSION,OPENINGBALANCE,CLOSINGBALANCE,OPENINGVALUE,CLOSINGVALUE,OPENINGRATE,CLOSINGRATE,GSTDETAILS.*,HSNDETAILS.*,STANDARDPRICELIST.*,STANDARDCOSTLIST.*"),
        "bills" => ("Bill", "*,NAME,PARENT,BILLDATE,OPENINGBALANCE,CLOSINGBALANCE,FINALDUEDATE"),
        "batches" => ("Batch", "*,NAME,PARENT,STOCKITEMNAME,GODOWNNAME,BATCHNAME,OPENINGBALANCE,CLOSINGBALANCE,OPENINGVALUE,CLOSINGVALUE"),
        "vouchers" => ("Voucher", "*,DATE,VOUCHERTYPENAME,PARTYLEDGERNAME,ISCANCELLED,ISOPTIONAL,AMOUNT,REMOTEGUID,ALLLEDGERENTRIES.*,ALLINVENTORYENTRIES.*,LEDGERENTRIES.*,INVENTORYENTRIES.*"),
        "groups" => ("Group", "*"),
        "godowns" => ("Godown", "*"),
        "units" => ("Unit", "*"),
        "stock_groups" => ("StockGroup", "*"),
        "stock_categories" => ("StockCategory", "*"),
        "voucher_types" => ("VoucherType", "*"),
        "cost_centres" => ("CostCentre", "*"),
        _ => return Err(invalid),
    };
    let parent_type = match object { "Bill" => Some("Ledger"), "Batch" => Some("StockItem"), _ => None };
    let (summary, range) = match (spec.kind.as_str(), parent_type, spec.parent_id.as_deref()) {
        ("tally.company_info", None, None) if object == "Company" && spec.from == 0 && spec.to == 0 => (false, false),
        ("tally.read_summary", None, None) if spec.from == 0 && spec.to == 0 => (true, false),
        ("tally.read_collection", Some(_), Some(parent)) if is_guid(parent) && spec.from == 0 && spec.to == 0 => (false, false),
        ("tally.read_collection", None, None) if spec.to > spec.from && spec.to <= i32::MAX as u32 && spec.to - spec.from <= 500 => (false, true),
        _ => return Err(invalid),
    };
    let date = spec.as_of.as_bytes();
    if date.len() != 10 || date[4] != b'-' || date[7] != b'-' ||
        !date.iter().enumerate().all(|(i,b)| i == 4 || i == 7 || b.is_ascii_digit()) {
        return Err(invalid);
    }
    let year = spec.as_of[..4].parse::<u32>().map_err(|_| invalid)?;
    let month = spec.as_of[5..7].parse::<u32>().map_err(|_| invalid)?;
    let day = spec.as_of[8..].parse::<u32>().map_err(|_| invalid)?;
    let month_days = match month {
        1 | 3 | 5 | 7 | 8 | 10 | 12 => 31,
        4 | 6 | 9 | 11 => 30,
        2 if year % 400 == 0 || (year % 4 == 0 && year % 100 != 0) => 29,
        2 => 28,
        _ => return Err(invalid),
    };
    if !(1900..=9999).contains(&year) || day == 0 || day > month_days { return Err(invalid); }
    let day = spec.as_of.replace('-', "");
    let (parent, child) = match (parent_type, spec.parent_id.as_deref()) {
        (Some(p), Some(id)) => (
            format!("<COLLECTION NAME=\"BridgeShopParent\"><TYPE>{p}</TYPE><FETCH>NAME,GUID</FETCH><SEARCHKEY>$GUID</SEARCHKEY><FILTERS>BridgeShopParentGUID</FILTERS></COLLECTION><SYSTEM TYPE=\"Formulae\" NAME=\"BridgeShopParentGUID\">$GUID = &quot;{id}&quot;</SYSTEM>"),
            format!("<CHILDOF>$$CollectionFieldByKey:$Name:&quot;{id}&quot;:BridgeShopParent</CHILDOF>"),
        ),
        _ => (String::new(), String::new()),
    };
    let fetch = if summary { "GUID,MASTERID,ALTERID".to_string() } else { format!("GUID,MASTERID,ALTERID,{methods}") };
    let (range_filter, range_formula) = if range {
        let lower = if spec.from > 0 { format!("$MasterID &gt; {} AND ", spec.from) } else { String::new() };
        ("<FILTERS>BridgeShopRange</FILTERS>", format!("<SYSTEM TYPE=\"Formulae\" NAME=\"BridgeShopRange\">{lower}$MasterID &lt;= {}</SYSTEM>", spec.to))
    } else { ("", String::new()) };
    let (company_filter, company_formula) = if object == "Company" {
        ("<FILTERS>BridgeShopCompany</FILTERS>", format!("<SYSTEM TYPE=\"Formulae\" NAME=\"BridgeShopCompany\">$GUID = &quot;{guid}&quot;</SYSTEM>"))
    } else { ("", String::new()) };
    let id = if summary { "BridgeShopSummary" } else { "BridgeShopSource" };
    let bucket = if summary { "<COLLECTION NAME=\"BridgeShopSummary\"><SOURCECOLLECTION>BridgeShopSource</SOURCECOLLECTION><BY>Bucket : \"shop\"</BY><AGGRCOMPUTE>RowCount : Sum : 1</AGGRCOMPUTE><AGGRCOMPUTE>LastID : Max : $MasterID</AGGRCOMPUTE><AGGRCOMPUTE>VersionTotal : Sum : $AlterID</AGGRCOMPUTE></COLLECTION>" } else { "" };
    let company = xml_text(company);
    Ok(format!(concat!(
        "<ENVELOPE><HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST><TYPE>Collection</TYPE><ID>{}</ID></HEADER>",
        "<BODY><DESC><STATICVARIABLES><SVCURRENTCOMPANY>{}</SVCURRENTCOMPANY><SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT>",
        "<SVFROMDATE TYPE=\"Date\">19000101</SVFROMDATE><SVTODATE TYPE=\"Date\">{}</SVTODATE></STATICVARIABLES><TDL><TDLMESSAGE>",
        "{}<COLLECTION NAME=\"BridgeShopSource\"><TYPE>{}</TYPE>{}<FETCH>{}</FETCH>{}{}</COLLECTION>{}{}{}",
        "</TDLMESSAGE></TDL></DESC></BODY></ENVELOPE>"
    ), id, company, day, parent, object, child, fetch, range_filter, company_filter, bucket, company_formula, range_formula))
}

fn target(export: &Export, cfg: &LocalConfig) -> Result<ErpTarget, Failure> {
    let mut matches = cfg.cloud.iter().flat_map(|cloud| &cloud.erp_targets).filter(|t| t.connection_id == export.connection_id);
    let Some(t) = matches.next() else { return Err(MISMATCH) };
    if matches.next().is_some() || t.provider != "tally" || t.company.as_deref() != Some(export.company.as_str())
        || t.company_guid.as_deref() != Some(export.company_guid.as_str()) {
        return Err(MISMATCH);
    }
    let mut endpoint = t.clone();
    // Avoid DNS resolution entirely. A separate operational path accepts LAN names.
    endpoint.host = if t.host.eq_ignore_ascii_case("localhost") { "127.0.0.1".into() } else { t.host.trim_matches(&['[', ']'][..]).into() };
    let address = endpoint.host.parse::<std::net::IpAddr>().map_err(|_| "invalid_reply")?;
    let acceptable = match address {
        std::net::IpAddr::V4(ip) => ip.is_loopback() || ip.is_private(),
        std::net::IpAddr::V6(ip) => ip.is_loopback() || ip.segments()[0] & 0xfe00 == 0xfc00,
    };
    if !acceptable || endpoint.port == 0 { return Err("invalid_reply"); }
    Ok(endpoint)
}

fn uniquely_named(xml: &str, company: &str) -> bool {
    use quick_xml::{events::Event, Reader, XmlVersion};
    let mut reader = Reader::from_str(xml);
    let mut matches = 0;
    loop {
        match reader.read_event() {
            Ok(Event::Start(e) | Event::Empty(e)) if e.name().as_ref() == "COMPANY" => {
                for attr in e.attributes() {
                    let Ok(attr) = attr else { return false };
                    if attr.key.as_ref() == "NAME" {
                        let Ok(name) = attr.normalized_value(XmlVersion::Implicit1_0) else { return false };
                        if name == company { matches += 1; }
                    }
                }
            }
            Ok(Event::DocType(_)) | Err(_) => return false,
            Ok(Event::Eof) => return matches == 1,
            _ => (),
        }
    }
}

async fn health(t: &ErpTarget, company: &str) -> Result<(), Failure> {
    let reply = tally_health(t).await;
    if !reply.ok {
        return Err(match reply.code.as_deref() {
            Some("tally_company_mismatch" | "tally_company_unpinned") => MISMATCH,
            _ => "tally_unavailable",
        });
    }
    if !uniquely_named(reply.body.as_deref().unwrap_or(""), company) { return Err(MISMATCH); }
    Ok(())
}

pub async fn execute<F, Fut>(export: &Export, cfg: &LocalConfig, authorize: F) -> Option<Result<String, Failure>>
where F: FnOnce() -> Fut, Fut: std::future::Future<Output = bool> {
    let prepared = async {
        let t = target(export, cfg)?;
        let xml = export_xml(&export.spec, &export.company, &export.company_guid)?;
        health(&t, &export.company).await?;
        Ok((t, xml))
    }.await;
    // Obtain one-shot authorization after the probe, immediately before sending the Export.
    if !authorize().await { return None; }
    let (t, xml) = match prepared { Ok(ok) => ok, Err(code) => return Some(Err(code)) };
    let result: InstructionResult = research_http(&t.host, t.port, &xml).await;
    if !result.ok {
        return Some(Err(match result.code.as_deref() {
            Some("response_too_large") => "oversized",
            Some("malformed") => "malformed",
            _ => "tally_unavailable",
        }));
    }
    if health(&t, &export.company).await.is_err() { return Some(Err("source_changed")); }
    Some(result.body.ok_or("invalid_reply"))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn spec(source: &str) -> Spec { serde_json::from_str(source).unwrap() }

    #[test]
    fn only_typed_export_and_approved_ranges() {
        let safe = r#"{"kind":"tally.read_collection","dataset":"vouchers","from":5,"to":30,"asOf":"2026-02-05"}"#;
        let result = export_xml(&spec(safe), "A & <B>", "company-guid").unwrap();
        assert!(result.contains("<TALLYREQUEST>Export</TALLYREQUEST>"));
        assert!(result.contains("<SVCURRENTCOMPANY>A &amp; &lt;B&gt;</SVCURRENTCOMPANY>"));
        assert!(result.contains("$MasterID &gt; 5 AND $MasterID &lt;= 30"));
        assert!(export_xml(&spec(&safe.replace("30", "700")), "A", "company-guid").is_err());
        assert!(export_xml(&spec(&safe.replace("read_collection", "post_voucher")), "A", "company-guid").is_err());
        assert!(serde_json::from_str::<Spec>(&safe.replace("}", ",\"url\":\"arbitrary\"}")).is_err());
        assert!(serde_json::from_str::<Spec>(&safe.replace("}", ",\"xml\":\"arbitrary\"}")).is_err());
    }

    #[test]
    fn ambiguous_same_name_is_rejected() {
        let reply = "<ENVELOPE><COMPANY NAME=\"A\"><GUID>first</GUID></COMPANY><COMPANY NAME=\"A\"><GUID>second</GUID></COMPANY></ENVELOPE>";
        assert!(!uniquely_named(reply, "A"));
        assert!(uniquely_named("<ENVELOPE><COMPANY NAME=\"A &amp; B\"><GUID>first</GUID></COMPANY></ENVELOPE>", "A & B"));
    }
    fn fixture(host: String, port: u16) -> (Export, LocalConfig) {
        let spec = spec(r#"{"kind":"tally.company_info","dataset":"company","from":0,"to":0,"asOf":"2026-02-05"}"#);
        let export = Export { connection_id: "erp".into(), company: "A".into(), company_guid: "company-guid".into(), spec };
        let cloud = crate::model::CloudConfig {
            erp_targets: vec![ErpTarget { connection_id: export.connection_id.clone(), provider: "tally".into(), host, port,
                company: Some(export.company.clone()), company_guid: Some(export.company_guid.clone()) }],
            ..Default::default()
        };
        (export, LocalConfig { cloud: Some(cloud), ..Default::default() })
    }

    #[test]
    fn config_is_the_only_destination_and_dns_is_not_used() {
        for host in ["router", "fixture.invalid", "8.8.8.8", "169.254.169.254"] {
            let (export, cfg) = fixture(host.into(), 9000);
            assert!(target(&export, &cfg).is_err(), "{host}");
        }
        let (mut export, cfg) = fixture("localhost".into(), 9000);
        assert_eq!(target(&export, &cfg).unwrap().host, "127.0.0.1");
        export.company_guid = "other-company".into();
        assert!(target(&export, &cfg).is_err());
    }

    #[tokio::test]
    async fn company_change_after_real_loopback_export_discards_bytes() {
        use std::io::{BufRead, BufReader, Read, Write};
        use std::net::TcpListener;
        use std::time::Duration;
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let (export, cfg) = fixture("127.0.0.1".into(), port);
        let server = std::thread::spawn(move || {
            let before = "<ENVELOPE><COMPANY NAME=\"A\"><GUID>company-guid</GUID></COMPANY></ENVELOPE>";
            let after = "<ENVELOPE><COMPANY NAME=\"A\"><GUID>wrong-guid</GUID></COMPANY></ENVELOPE>";
            let mut sent = Vec::new();
            for result in [before, "<ENVELOPE/>", after] {
                let (mut stream, _) = listener.accept().unwrap();
                stream.set_read_timeout(Some(Duration::from_secs(3))).unwrap();
                let mut reader = BufReader::new(&stream);
                let mut content_length = 0;
                loop {
                    let mut line = String::new();
                    assert!(reader.read_line(&mut line).unwrap() > 0);
                    if line == "\r\n" { break; }
                    if let Some(value) = line.to_ascii_lowercase().strip_prefix("content-length:") {
                        content_length = value.trim().parse().unwrap();
                    }
                }
                let mut body = vec![0; content_length];
                reader.read_exact(&mut body).unwrap();
                sent.push(String::from_utf8(body).unwrap());
                write!(stream, "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}", result.len(), result).unwrap();
            }
            sent
        });
        assert_eq!(execute(&export, &cfg, || async { true }).await, Some(Err("source_changed")));
        let requests = server.join().unwrap();
        assert!(requests.iter().all(|xml| xml.contains("<TALLYREQUEST>Export</TALLYREQUEST>")));
        assert!(requests[1].contains("<SVCURRENTCOMPANY>A</SVCURRENTCOMPANY>"));
    }

}
