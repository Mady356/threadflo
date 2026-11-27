/** Entirely invented fixtures. Native-looking keys do not establish populated live fields. */
import { SHIPROCKET_HOST, SHIPROCKET_FIXTURE_HOST } from "../../lib/research/adapters/shiprocket";
import { canonicalJson, RawNumber, type JsonValue } from "../../lib/research/json";
import { textBytes, type Transport } from "../../lib/research/http";
import type { Credentials, HttpRequest } from "../../lib/research/contract";

export const shiprocketFixtureCredentials = (account: "A" | "B" = "A"): Credentials => ({ access_token: `fixture-shiprocket-${account}`, company_id: `SYN-SR-${account}`, write_access_exception_reference: `SYNTHETIC-WRITE-ACCESS-EXCEPTION-${account}` });
export const shiprocketFixtureRows = (account: "A" | "B" = "A", edited = false) => {
  const company_id = `SYN-SR-${account}`;
  const shipments: Record<string, JsonValue>[] = [
    { id: new RawNumber("9007199254740993"), company_id, order_id: "1001", awb: "1234567890123", courier: "Delhivery Surface", courier_id: 10, status: "DELIVERED", status_id: 7, payment_method: "COD", channel_id: "501", channel_order_id: "gid://shopify/Order/7001", products: [{ sku: "SYN-SARI-01", quantity: 1 }], weight: "0.50", volumetric_weight: "0.60", length: "20", breadth: "15", height: "10", freight_charges: "80.00", cod_charges: "20.00", tax: "18.00", delivered_date: "2026-11-20 18:00:00", customer_name: "Synthetic Customer", customer_email: "customer@example.test", customer_phone: "9999900001", customer_address: "Synthetic address only", customer_state: "Delhi", customer_country: "India", qr_code: "https://payment.example.test/SYNTHETIC" },
    { id: "2002", company_id, order_id: "1001", awb: "SYN-AWB-002", courier: "Blue Dart", courier_id: 1, status: "IN TRANSIT", status_id: 18, payment_method: "Prepaid", channel_order_id: "gid://shopify/Order/7001", products: [{ sku: "SYN-SARI-02", quantity: 1 }], weight: "0.50", freight_charges: "90.00", customer_state: "Maharashtra" },
    { id: "2003", company_id, order_id: "1002", awb: "SYN-AWB-003", courier: "DTDC", courier_id: 6, status: "RTO DELIVERED", status_id: 10, is_rto: true, payment_method: "COD", products: [{ sku: "SYN-SARI-03", quantity: 1 }], freight_charges: "70.00", rto_charges: "60.00", cod_charges: "0.00", customer_state: "Delhi" },
    { id: "2004", company_id, order_id: "1003", awb: "SYN-AWB-R01", courier: "Xpressbees", courier_id: 33, status: "DELIVERED", status_id: 7, is_return: true, forward_shipment_id: "9007199254740993", products: [{ sku: "SYN-SARI-01", quantity: 1 }], freight_charges: "65.00", customer_state: "Delhi" },
    { id: "2005", company_id, order_id: "1004", awb: "SYN-AWB-X01", courier: "Delhivery Surface", courier_id: 10, status: "DELIVERED", status_id: 7, replacement_for_shipment_id: "9007199254740993", products: [{ sku: "SYN-SARI-01", quantity: 1 }], customer_state: "Delhi" },
    { id: "2006", company_id, order_id: "1005", awb: "SYN-AWB-006", courier: "Delhivery Surface", courier_id: 10, status: "CANCELED", status_id: 8, products: [{ sku: "SYN-SARI-06", quantity: 1 }], customer_state: "Karnataka" },
  ];
  // A deterministic source correction, never a new identity or retrieval timestamp.
  if (edited) shipments[0].freight_charges = "85.00";
  const orders: Record<string, JsonValue>[] = [
    { id: "1001", company_id, channel_id: "501", channel_order_id: "gid://shopify/Order/7001", payment_method: "COD", sub_total: "1500.00", products: [{ id: "p1", channel_sku: "SYN-SARI-01", quantity: 1, selling_price: new RawNumber("1500.00") }], shipments: shipments.slice(0, 2), awb_data: { charges: { applied_weight_amount: "70.00", freight_charges: "80.00", cod_charges: "20.00", zone: "C" } }, customer_name: "Synthetic Customer", customer_email: "customer@example.test" },
    { id: "1002", company_id, channel_id: "502", channel_order_id: "SYN-OTHER-7002", payment_method: "COD", sub_total: "2000.00", shipments: [shipments[2]] },
    { id: "1003", company_id, channel_order_id: "SYN-RETURN-7001", existing_order_id: "1001", return_order_type: "1", status: "RETURN DELIVERED", shipments: [shipments[3]] },
  ];
  const tracking: Record<string, Record<string, JsonValue>> = {};
  const scans = [
    { date: "2026-11-20 18:00:00", status: "DL", activity: "Delivered", location: "Synthetic depot", "sr-status": "7" },
    { date: "2026-11-19 08:00:00", status: "UD", activity: "Customer unavailable (courier claim)", location: "Synthetic depot", "sr-status": "21" },
    { date: "2026-11-18 10:00:00", status: "PU", activity: "Picked up", location: "Synthetic depot", "sr-status": "42" },
    { date: "2026-11-19 08:00:00", status: "UD", activity: "Customer unavailable (courier claim)", location: "Synthetic depot", "sr-status": "21" },
  ];
  for (const s of shipments) {
    const id = s.id instanceof RawNumber ? s.id.source : String(s.id);
    tracking[id] = id === "2002" ? { tracking_data: { track_status: 0, error: "Tracking not available" } } : { tracking_data: { track_status: 1, shipment_status: s.status_id ?? 7, shipment_track: [{ id: s.id, awb_code: s.awb, shipment_id: s.id, current_status: s.status }], shipment_track_activities: id === "9007199254740993" ? scans : [{ date: "2026-11-21 10:00:00", status: s.status, activity: s.status, "sr-status": s.status_id ?? 7 }] } };
  }
  return {
    shipments, orders, tracking,
    returns: orders.filter((r) => r.id === "1003"),
    ndr: [{ id: "3001", company_id, shipment_id: "9007199254740993", awb: "1234567890123", ndr_attempt: 1, ndr_reason: "Customer unavailable (courier claim)", channel_order_id: "gid://shopify/Order/7001", status: "DELIVERED", customer_phone: "9999900001" }, { id: "3002", company_id, shipment_id: "2003", awb: "SYN-AWB-003", ndr_attempt: 3, ndr_reason: "Customer refused (courier claim)", status: "RTO DELIVERED" }],
    channels: [{ id: "501", company_id, name: "Synthetic Shopify", code: "SH", store_name: "Synthetic shop", vendor_id: "SYN-USER-A", channel_data: { token: "SYNTHETIC-NOT-A-TOKEN" } }, { id: "502", company_id, name: "Synthetic custom", code: "CS" }],
    pickup_locations: [{ id: "601", company_id, pickup_location: "Synthetic warehouse", state: "Delhi", country: "India", address: "Synthetic street", phone: "9999900002", rto: { address: "Synthetic return location", state: "Delhi" } }],
    wallet: { company_id, data: { company_id, balance_amount: "853.00" } },
    statements: { company_id, data: { company_id, balance_amount: "853.00" } },
    weight_discrepancies: [{ id: "8001", company_id, awb_code: "1234567890123", shipment_id: "9007199254740993", applied_weight: "0.50", charged_weight: "0.75", fwd_applied_amount: "70.00", fwd_charged_amount: "80.00", rto_applied_amount: "0.00", rto_charged_amount: "0.00", total_applied_amount: "70.00", total_charged_amount: "80.00", dispute_status: "SYNTHETIC unresolved" }],
  };
};

export interface ShiprocketFixtureOptions {
  edited?: boolean;
  requests?: HttpRequest[];
  emptyAccount?: boolean;
  foreignCompany?: boolean;
  badPagination?: boolean;
  fail?: { path: string; status: number; times: number; retryAfter?: string };
}
export function shiprocketFixtureTransport(options: ShiprocketFixtureOptions = {}): Transport {
  let failures = 0;
  return async (req) => {
    options.requests?.push({ ...req });
    const url = new URL(req.url);
    if (![SHIPROCKET_HOST, SHIPROCKET_FIXTURE_HOST].includes(url.hostname)) throw new Error("Fixture transport refuses undeclared Shiprocket hosts");
    const response = (status: number, body: unknown, headers: Record<string, string> = {}) => ({ status, headers, bytes: textBytes(canonicalJson(body)) });
    if (req.method === "POST" && url.pathname === "/v1/external/auth/login") {
      const body = JSON.parse(req.body ?? "{}");
      if (body.password !== "fixture-password" || !/^fixture-[ab]@shiprocket\.test$/.test(body.email ?? "")) return response(401, { message: "Unauthorized" });
      return response(200, { id: body.email.includes("-a@") ? 71 : 72, company_id: body.email.includes("-a@") ? "SYN-SR-A" : "SYN-SR-B", token: `fixture-shiprocket-${body.email.includes("-a@") ? "A" : "B"}`, created_at: "2026-11-01 10:00:00" });
    }
    if (req.method === "POST" && url.pathname === "/v1/external/auth/logout" && req.purpose === "auth") return { status: 202, headers: { "content-type": "text/plain" }, bytes: textBytes("Token is invalidated. User is logout successfully") };
    if (req.method !== "GET") throw new Error("Fixture transport received mutation");
    const token = req.headers?.authorization?.replace(/^Bearer /, "");
    if (!/^fixture-shiprocket-[AB]$/.test(token ?? "")) return response(401, { message: "Expired token" });
    const account = token!.endsWith("A") ? "A" : "B";
    const rows = shiprocketFixtureRows(account, options.edited === true);
    if (options.fail && url.pathname === options.fail.path && failures++ < options.fail.times) return response(options.fail.status, { message: "Synthetic fault" }, { "retry-after": options.fail.retryAfter ?? "0.01" });
    const paths: Record<string, keyof typeof rows> = {
      "/orders": "orders", "/shipments": "shipments", "/orders/processing/return": "returns", "/ndr/all": "ndr", "/channels": "channels", "/settings/company/pickup": "pickup_locations", "/account/details/wallet-balance": "wallet", "/account/details/statement": "statements", "/billing/discrepancy": "weight_discrepancies",
    };
    const path = url.pathname.replace(/^\/v1\/external/, "");
    const tracking = /^\/courier\/track\/shipment\/(\d+)$/.exec(path);
    if (tracking) return rows.tracking[tracking[1]] ? response(200, rows.tracking[tracking[1]]) : response(404, { message: "Not found" });
    const detail = /^\/(shipments|orders\/show)\/(\d+)$/.exec(path);
    if (detail) {
      const collection = detail[1] === "shipments" ? rows.shipments : rows.orders;
      const found = collection.find((x) => (x.id instanceof RawNumber ? x.id.source : String(x.id)) === detail[2]);
      return found ? response(200, { data: { ...found, ...(options.foreignCompany ? { company_id: "SYN-SR-FOREIGN" } : {}) } }) : response(404, { message: "Not found" });
    }
    const dataset = paths[path];
    if (!dataset) throw new Error(`Undeclared fixture path ${path}`);
    const values = rows[dataset];
    if (!Array.isArray(values)) return response(200, values);
    if (dataset === "channels") return response(200, { data: values });
    const list = options.emptyAccount && dataset === "shipments" ? [] : values;
    const page = Number(url.searchParams.get("page") ?? "1");
    const size = Number(url.searchParams.get("per_page") ?? "15");
    const selected = list.slice((page - 1) * size, page * size);
    return response(200, { data: dataset === "pickup_locations" ? { shipping_address: selected } : selected, meta: { pagination: { total: list.length, count: selected.length, per_page: size, current_page: options.badPagination ? page + 1 : page, total_pages: Math.max(1, Math.ceil(list.length / size)), links: { next: "https://evil.example/never-follow" } } } });
  };
}
