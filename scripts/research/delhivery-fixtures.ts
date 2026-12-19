/** Synthetic, locally generated fixtures. Not real merchant data or captured API samples. */
import type { Credentials, HttpRequest } from "../../lib/research/contract";
import { createHash } from "node:crypto";
import { DELHIVERY_HOST, DELHIVERY_FIXTURE_HOST, DELHIVERY_TRACK_PATH } from "../../lib/research/adapters/delhivery";
import { deriveDelhiveryReportCohort, interpretLogisticsReport, reportSheetFromJson } from "../../lib/research/adapters/logistics-reports";
import { canonicalJson, parseLossless, RawNumber, type JsonValue } from "../../lib/research/json";
import { textBytes, type RawResponse, type Transport } from "../../lib/research/http";

const scan = (at: string, code: string, description: string, type = "UD") => ({ ScanDetail: { ScanDateTime: at, ScanType: type, Scan: description, StatusCode: code, ScannedLocation: "Synthetic hub region NORTH", Instructions: "Synthetic courier claim; no verified customer conduct" } });
const transiting = scan("2026-11-19T10:00:00+05:30", "X-PIOM", "In Transit");

export const delhiveryTrackingFixtures = {
  "SYN-DELHIVERY-A": [
    { Shipment: {
      AWB: "1234567890123", Client: "SYN-DELHIVERY-A", ReferenceNo: "SHOPIFY-SYN-1001", OrderType: "COD", CODAmount: "1200.00", DeclaredValue: "1200.00", ProductQuantity: 1,
      Status: { Status: "Delivered", StatusType: "DL", StatusDateTime: "2026-11-21T17:00:00+05:30", StatusLocation: "Synthetic region NORTH", Instructions: "Synthetic delivery claim" },
      Consignee: { Name: "Synthetic Recipient", Address1: "Synthetic address not collected from a person", Phone: "0000000000", City: "Synthetic City" },
      Region: "NORTH", Service: "Surface", ExpectedDeliveryDate: "2026-11-22", PickUpDate: "2026-11-18T09:00:00+05:30", DeliveryDate: "2026-11-21T17:00:00+05:30",
      Scans: [scan("2026-11-18T09:00:00+05:30", "X-PPOM", "Picked Up"), transiting, transiting, scan("2026-11-18T12:00:00+05:30", "X-PIOM", "In Transit"), scan("2026-11-21T17:00:00+05:30", "EOD-38", "Delivered", "DL")],
    } },
    { Shipment: {
      AWB: "1234567890124", Client: "SYN-DELHIVERY-A", ReferenceNo: "SHOPIFY-SYN-1001", OrderType: "COD", CODAmount: "800.00", ProductQuantity: 1,
      Status: { Status: "RTO", StatusType: "RT", StatusDateTime: "2026-11-24T14:00:00+05:30" },
      Region: "NORTH", Service: "Surface", ReturnedDate: "2026-11-24T14:00:00+05:30",
      Scans: [scan("2026-11-18T09:00:00+05:30", "X-PPOM", "Picked Up"), scan("2026-11-20T10:00:00+05:30", "EOD-43", "Consignee refused"), scan("2026-11-21T10:00:00+05:30", "EOD-74", "Consignee unavailable"), scan("2026-11-24T14:00:00+05:30", "RT-DL", "Returned to origin", "RT")],
    } },
    { Shipment: {
      AWB: "1234567890125", Client: "SYN-DELHIVERY-A", ReferenceNo: "RETURN-SYN-1001", OrderType: "Pickup", OriginalForwardAWB: "1234567890123", SyntheticRelationshipEvidence: "explicit customer return after successful forward delivery",
      Status: { Status: "Delivered", StatusType: "RT", StatusDateTime: "2026-11-26T14:00:00+05:30" },
      Region: "NORTH", Service: "Reverse", Scans: [scan("2026-11-25T11:00:00+05:30", "RVP-PU", "Reverse picked up", "RT"), scan("2026-11-26T14:00:00+05:30", "RVP-DL", "Reverse delivered", "RT")],
    } },
  ],
  "SYN-DELHIVERY-B": [
    { Shipment: { AWB: "1234567890123", Client: "SYN-DELHIVERY-B", ReferenceNo: "DIRECT-SYN-2001", OrderType: "Prepaid", Status: { Status: "In Transit", StatusType: "UD", StatusDateTime: "2026-11-20T11:00:00+05:30" }, Region: "WEST", Service: "Express", Scans: [scan("2026-11-20T11:00:00+05:30", "X-PIOM", "In Transit")] } },
  ],
};

/** Explicitly mapped invented headers; no claim of exact native export compatibility. */
export function delhiveryFixtureReport(account: "A" | "B" = "A", tenantId = account === "A" ? "tenant-a" : "tenant-b") {
  const clientName = `SYN-DELHIVERY-${account}`;
  const sourceRows = delhiveryTrackingFixtures[clientName as keyof typeof delhiveryTrackingFixtures].map(entry => ({
    "Waybill": entry.Shipment.AWB, "Account ID": clientName, "Client name": clientName,
    "Original order reference": entry.Shipment.ReferenceNo,
  }));
  const bytes = Buffer.from(JSON.stringify(sourceRows));
  const provenance = { tenantId, accountId: clientName, clientName, documentId: `SYN-DELHIVERY-REPORT-${account}`, sha256: createHash("sha256").update(bytes).digest("hex"), filename: `synthetic-delhivery-${account}-shipment-report.json`, period: { from: "2026-11-01", to: "2026-11-27" }, timezone: "Asia/Kolkata", currency: "INR", generatedAt: null };
  const interpretation = interpretLogisticsReport({ provider: "delhivery", kind: "shipment_history", provenance, sheet: reportSheetFromJson(sourceRows, Object.keys(sourceRows[0])), mapping: { awb: { header: "Waybill" }, account_id: { header: "Account ID" }, client_name: { header: "Client name" }, order_reference: { header: "Original order reference" } }, synthetic: true });
  const cohort = deriveDelhiveryReportCohort(interpretation, { tenantId, accountId: clientName, clientName, reportDocumentId: provenance.documentId, reportSha256: provenance.sha256, authorizationRef: `SYN-DELHIVERY-AUTH-${account}` });
  return { bytes, interpretation, cohort };
}
export function delhiveryFixtureCredentials(account: "A" | "B" = "A", tenantId = account === "A" ? "tenant-a" : "tenant-b"): Credentials {
  return { api_token: `synthetic-delhivery-${account.toLowerCase()}`, account_id: `SYN-DELHIVERY-${account}`, client_name: `SYN-DELHIVERY-${account}`, account_authorization_reference: `SYN-DELHIVERY-AUTH-${account}`, write_access_exception_reference: `SYN-DELHIVERY-WRITE-EXCEPTION-${account}`, report_cohort: JSON.stringify(delhiveryFixtureReport(account, tenantId).cohort) };
}
export const delhiveryCredentialsA = delhiveryFixtureCredentials();
export const delhiveryCredentialsB = delhiveryFixtureCredentials("B");

export class DelhiveryFixture {
  calls: HttpRequest[] = [];
  rows: Record<string, JsonValue[]> = parseLossless(JSON.stringify(delhiveryTrackingFixtures)) as Record<string, JsonValue[]>;
  nextStatus: number | null = null;
  nextHeaders: Record<string, string> = {};
  missingAwbs = new Set<string>();
  malformedBody: string | null = null;
  exposeClient = false;
  edited = false;
  /** In-process transport, never a network fallback. */
  transport: Transport = async (req) => {
    this.calls.push({ ...req, headers: req.headers ? { ...req.headers } : undefined });
    const reply = (body: JsonValue, status = 200, headers = {}): RawResponse => ({ status, headers, bytes: textBytes(canonicalJson(body)) });
    const u = new URL(req.url);
    if (![DELHIVERY_HOST, DELHIVERY_FIXTURE_HOST].includes(u.hostname) || u.pathname !== DELHIVERY_TRACK_PATH || req.method !== "GET" || [...u.searchParams.keys()].some(key => key !== "waybill")) throw new Error("Fixture transport rejects every unsupported provider request; no network fallback");
    if (this.nextStatus !== null) { const s = this.nextStatus; this.nextStatus = null; return reply({}, s, this.nextHeaders); }
    if (this.malformedBody !== null) return { status: 200, headers: {}, bytes: textBytes(this.malformedBody) };
    const credentials = req.headers?.authorization === `Token ${delhiveryCredentialsA.api_token}` ? delhiveryCredentialsA : req.headers?.authorization === `Token ${delhiveryCredentialsB.api_token}` ? delhiveryCredentialsB : null;
    if (!credentials) return reply({}, 401);
    const requested = (u.searchParams.get("waybill") ?? "").split(",");
    const data = (this.rows[credentials.client_name] ?? []).filter((entry) => {
      const shipment = (entry as Record<string, JsonValue>).Shipment as Record<string, JsonValue>;
      const awb = shipment.AWB instanceof RawNumber ? shipment.AWB.source : String(shipment.AWB);
      return requested.includes(awb) && !this.missingAwbs.has(awb);
    });
    return reply({ ShipmentData: data.map(entry => {
      const copy = parseLossless(canonicalJson(entry)) as Record<string, JsonValue>;
      const shipment = copy.Shipment as Record<string, JsonValue>;
      // Correct one source estimate without changing AWB/account/report membership.
      const awb = shipment.AWB instanceof RawNumber ? shipment.AWB.source : String(shipment.AWB);
      if (this.edited && awb === "1234567890123") shipment.ExpectedDeliveryDate = "2026-11-23";
      if (!this.exposeClient) delete shipment.Client;
      return copy;
    }) });
  };
}

export const createDelhiveryFixtureTransport = () => new DelhiveryFixture().transport;
