/**
 * Writes the synthetic courier exports used by the geography tests and demo.
 * Deterministic (seeded). Every value is invented, including the "personal"
 * columns, which exist only to prove that the importer ignores them.
 *
 *   node --import tsx scripts/geography-courier-fixture.ts
 */
import { mkdirSync, writeFileSync } from "node:fs";

let seed = 20261212;
const rand = () => { seed = (seed + 0x6d2b79f5) | 0; let t = seed; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const pick = <T,>(xs: T[]) => xs[Math.floor(rand() * xs.length)];

type Market = { pin: string; n: number; codShare: number; rtoCod: number; rtoPrepaid: number; days: [number, number] };
const MARKETS: Market[] = [
  { pin: "400001", n: 80, codShare: 0.35, rtoCod: 0.1, rtoPrepaid: 0.03, days: [1, 3] },
  { pin: "400050", n: 100, codShare: 0.35, rtoCod: 0.1, rtoPrepaid: 0.03, days: [1, 3] },
  { pin: "400070", n: 40, codShare: 0.4, rtoCod: 0.12, rtoPrepaid: 0.04, days: [1, 3] },
  { pin: "400612", n: 50, codShare: 0.45, rtoCod: 0.12, rtoPrepaid: 0.04, days: [2, 4] },
  { pin: "401404", n: 12, codShare: 0.6, rtoCod: 0.2, rtoPrepaid: 0.05, days: [3, 6] },
  { pin: "344001", n: 45, codShare: 0.75, rtoCod: 0.3, rtoPrepaid: 0.08, days: [5, 9] },
  { pin: "344022", n: 15, codShare: 0.8, rtoCod: 0.3, rtoPrepaid: 0.08, days: [6, 10] },
  { pin: "344708", n: 10, codShare: 0.8, rtoCod: 0.3, rtoPrepaid: 0.08, days: [6, 10] },
  { pin: "345001", n: 8, codShare: 0.7, rtoCod: 0.25, rtoPrepaid: 0.08, days: [6, 10] },
  { pin: "500001", n: 40, codShare: 0.4, rtoCod: 0.12, rtoPrepaid: 0.04, days: [2, 4] },
  { pin: "560103", n: 30, codShare: 0.3, rtoCod: 0.1, rtoPrepaid: 0.03, days: [2, 4] },
];
const COURIERS = ["Courier A", "Courier B"];
const ist = (t: number) => new Date(t + 5.5 * 3600e3).toISOString().slice(0, 16).replace("T", " ");

type Row = Record<string, string>;
const rows: Row[] = [];
let awb = 900000;
for (const m of MARKETS) {
  for (let i = 0; i < m.n; i++) {
    const cod = rand() < m.codShare;
    const courier = pick(COURIERS);
    // Courier B is slower and returns more in Barmer (the demo's courier comparison).
    const slow = courier === "Courier B" && m.pin.startsWith("344") ? 1.4 : 1;
    const rto = rand() < (cod ? m.rtoCod : m.rtoPrepaid) * slow;
    const lost = !rto && rand() < 0.005;
    const inTransit = !rto && !lost && rand() < 0.03;
    const picked = Date.parse("2026-07-01T10:00:00+05:30") + Math.floor(rand() * 120) * 86400e3 + Math.floor(rand() * 8) * 3600e3;
    const days = (m.days[0] + rand() * (m.days[1] - m.days[0])) * slow;
    const delivered = picked + days * 86400e3;
    const edd = picked + Math.ceil(m.days[1] * 0.9) * 86400e3;
    const attempts = rto ? 3 : rand() < (m.pin.startsWith("344") ? 0.25 : 0.1) ? 2 : 1;
    const status = rto ? pick(["RTO Delivered", "RTO DELIVERED", "Returned to origin"]) : lost ? "Lost" : inTransit ? pick(["In Transit", "Out For Delivery", "NDR - Customer not available"]) : "Delivered";
    rows.push({
      "AWB Code": `SYN${awb++}`, "Order ID": `SYN-ORD-${awb}`, "Courier Company": courier, "Payment Method": cod ? "COD" : "Prepaid",
      Status: status, "Status Date": ist(rto ? delivered + 4 * 86400e3 : inTransit ? picked + 86400e3 : delivered),
      "Customer Name": `Synthetic Person ${awb}`, "Customer Phone": "0000000000", "Address Line 1": "Synthetic address, not real",
      "Customer Pincode": m.pin, "Pickedup Date": ist(picked), "Delivered Date": status === "Delivered" ? ist(delivered) : "", EDD: ist(edd),
      "Delivery Attempts": String(attempts),
    });
  }
}
// Exports get re-downloaded and statuses change: add exact replays, earlier in-transit rows, and two contradictory finals.
const replays = rows.slice(0, 20).map((r) => ({ ...r }));
const earlier = rows.filter((r) => r.Status === "Delivered").slice(5, 20).map((r) => ({ ...r, Status: "In Transit", "Delivered Date": "", "Status Date": r["Pickedup Date"] }));
const contradictory = rows.filter((r) => r.Status === "Delivered" && r["Customer Pincode"] === "344001").slice(0, 2).map((r) => ({
  ...r, Status: "RTO Delivered", "Delivered Date": "", "Status Date": ist(Date.parse(r["Status Date"].replace(" ", "T") + ":00+05:30") + 6 * 86400e3 - 5.5 * 3600e3),
}));
const broken: Row[] = [
  { ...rows[1], "AWB Code": "", Status: "Delivered" },
  { ...rows[2], "AWB Code": "SYN-BADPIN", "Customer Pincode": "40001" },
];
const all = [...earlier, ...rows, ...replays, ...contradictory, ...broken];
const csv = (list: Row[]) => {
  const h = Object.keys(list[0]);
  const q = (v: string) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  return [h.join(","), ...list.map((r) => h.map((k) => q(r[k] ?? "")).join(","))].join("\n") + "\n";
};
mkdirSync("fixtures/geography/courier", { recursive: true });
writeFileSync("fixtures/geography/courier/aggregator-export.synthetic.csv", csv(all));

// A second, courier-direct layout with different headers, to exercise the aliases.
const direct = rows.slice(0, 12).map((r) => ({
  waybill: r["AWB Code"], destination_pincode: r["Customer Pincode"], status_text: r.Status.toUpperCase(),
  cod: r["Payment Method"] === "COD" ? "Yes" : "No", updated_at: r["Status Date"].replace(" ", "T") + ":00+05:30",
  picked_up_at: r["Pickedup Date"], delivered_at: r["Delivered Date"], consignee_name: "Synthetic", consignee_mobile: "0000000000",
}));
writeFileSync("fixtures/geography/courier/courier-direct.synthetic.csv", csv(direct));
console.log(`aggregator export: ${all.length} rows (${rows.length} shipments); courier-direct: ${direct.length} rows`);
