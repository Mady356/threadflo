/**
 * Local development only: a seeded demo organisation and a simulated agent so
 * print.localhost works without Supabase or a Windows PC. The simulator drives
 * jobs through the real claim and report code paths in service.ts, so what you
 * see in dev is what the agent protocol does in production.
 *
 * Never used when Supabase is configured (getBridgeStore returns the Supabase store).
 */

import { ensureOrganisation, poll, reportPrintJob, reportSyncJob } from "./service";
import { hashDeviceSecret } from "./security";
import { DEFAULT_SETTINGS } from "./settings";
import type { MemoryBridgeStore } from "./store";
import type { BridgeDeviceRow, ErpConnectionRow, PrinterRow, PrintJobRow, SyncJobRow } from "./types";

const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
const startedAt = Date.now();

export async function seedDemoOrganisation(store: MemoryBridgeStore, businessId: string, businessName: string) {
  if (store.seeded.has(businessId)) return;
  store.seeded.add(businessId);
  const loc = (name: string) => ({ id: `${businessId}-loc-${name.toLowerCase().replace(/\s+/g, "-")}`, name });
  const [front, warehouse, production, office] = [loc("Front Store"), loc("Warehouse"), loc("Production"), loc("Office")];
  store.locations.set(businessId, [front, warehouse, production, office]);

  await ensureOrganisation({ businessId, userId: "" });

  const device = async (name: string, location: string, os: "windows" | "macos", osVersion: string, lastSeen: number, online: boolean, discovered: BridgeDeviceRow["discovered_printers"]) =>
    (await store.insert<BridgeDeviceRow>("bridge_devices", {
      business_id: businessId, location_id: location, name, os, os_version: osVersion, bridge_version: "0.2.0",
      secret_hash: hashDeviceSecret(`tfd_demo_${name}`), last_seen_at: ago(lastSeen), paired_at: ago(60 * 24 * 12),
      health: { demo: online, autostart: true, queue: { pending: 0, offlineHeld: 0 } } as never,
      discovered_printers: discovered, discovered_at: ago(lastSeen),
    }))[0];

  const billing = await device("Billing Counter PC", front.id, "windows", "11", 0.4, true, [
    { systemName: "HP LaserJet M404", driver: "HP LaserJet Pro M404-M405 PCL 6", port: "USB001", isDefault: true, status: "offline" },
    { systemName: "EPSON TM-T82 Receipt", driver: "EPSON TM-T82 ReceiptE4", port: "USB002", status: "online" },
  ]);
  const ware = await device("Warehouse PC", warehouse.id, "windows", "11", 0.9, true, [
    { systemName: "ZDesigner ZD421-203dpi ZPL", driver: "ZDesigner ZD421-203dpi ZPL", port: "USB001", status: "online" },
    { systemName: "TSC TE244", driver: "TSC TE244", port: "USB003", status: "online" },
    { systemName: "Microsoft Print to PDF", driver: "Microsoft Print To PDF", port: "PORTPROMPT:", status: "online" },
  ]);
  await device("Owner Laptop", office.id, "macos", "15", 62, false, []);

  const printer = async (row: Partial<PrinterRow>) => (await store.insert<PrinterRow>("printers", { business_id: businessId, ...row }))[0];
  const zebra = await printer({ device_id: ware.id, location_id: warehouse.id, system_name: "ZDesigner ZD421-203dpi ZPL", display_name: "Zebra ZD421", purpose: "labels", profile_id: "zebra-zpl-203", language: "zpl", dpi: 203, status: "online" });
  const tsc = await printer({ device_id: ware.id, location_id: production.id, system_name: "TSC TE244", display_name: "TSC TE244", purpose: "labels", profile_id: "tsc-tspl-203", language: "tspl", dpi: 203, status: "online" });
  const hp = await printer({ device_id: billing.id, location_id: front.id, system_name: "HP LaserJet M404", display_name: "HP LaserJet", purpose: "documents", profile_id: "driver-document", language: "driver", dpi: 600, status: "offline" });

  await store.update("bridge_settings", { business_id: businessId }, {
    onboarding_completed_at: ago(60 * 24 * 12),
    onboarding_selection: ["label_printer", "document_printer", "erp"],
    settings: { ...DEFAULT_SETTINGS, holdLabelsAbove: 50, defaultPrinters: { productLabels: zebra.id, cartonLabels: tsc.id, documents: hp.id, receipts: null } },
  });

  const conn = async (row: Partial<ErpConnectionRow>) => (await store.insert<ErpConnectionRow>("erp_connections", { business_id: businessId, ...row }))[0];
  const tally = await conn({ provider: "tally", display_name: "TallyPrime", is_primary: true, status: "connected", connection_mode: "bridge_local_http", device_id: billing.id, config: { host: "127.0.0.1", port: 9000, company: "Palki Textiles", lastVoucher: "23982" }, last_sync_at: ago(2), last_health_at: ago(2) });
  const success = await conn({ provider: "success", display_name: "Success ERP", status: "connected", connection_mode: "bridge_local_http", device_id: ware.id, config: { server: "192.168.1.50", port: 8080, database: "SUCCESSDB" }, last_sync_at: ago(7), last_health_at: ago(7) });
  for (const [kind, value] of [["sales_ledger", "Sales Accounts"], ["purchase_ledger", "Purchase Accounts"], ["customer_account", "Cash"], ["supplier_account", "Sundry Creditors"], ["inventory_location", "Main Location"]] as const) {
    await store.insert("erp_mappings", { business_id: businessId, connection_id: tally.id, kind, local_key: "default", remote_value: value });
  }

  const labels = (name: string, size: string, copies: number) => [{ copies, fields: { item_name: name, size, colour: "Indigo", sku: `TSH-BLU-${size}`, barcode: "8901234567890", mrp: "₹799", business_name: businessName, product_id: "TF-00412" } }];
  const snap = async (kind: string) => {
    const t = (await store.select<{ name: string; width_mm: number; height_mm: number; gap_mm: number; elements: unknown; id: string; kind: string }>("label_templates", { business_id: businessId, kind }, { limit: 1 }))[0];
    return { id: t.id, snapshot: { name: t.name, width_mm: t.width_mm, height_mm: t.height_mm, gap_mm: t.gap_mm, elements: t.elements } };
  };
  const product = await snap("product");
  const carton = await snap("carton");
  const print = (row: Partial<PrintJobRow>) => store.insert("print_jobs", { business_id: businessId, requested_by_name: "Meera", ...row });
  await print({ title: "Kurta – PO-1031", printer_id: zebra.id, template_id: product.id, template_snapshot: product.snapshot as never, payload: labels("Cotton Kurta", "M", 100), quantity: 100, labels_printed: 100, status: "completed", attempt_count: 1, claimed_by_device_id: ware.id, created_at: ago(3), started_at: ago(3), completed_at: ago(2) });
  await print({ title: "Cartons – PO-1031", printer_id: tsc.id, template_id: carton.id, template_snapshot: carton.snapshot as never, payload: labels("Cotton Kurta", "M", 12), quantity: 12, labels_printed: 12, status: "completed", attempt_count: 1, claimed_by_device_id: ware.id, created_at: ago(15), started_at: ago(15), completed_at: ago(15) });
  await print({ title: "Cotton T-Shirt (M)", printer_id: zebra.id, template_id: product.id, template_snapshot: product.snapshot as never, payload: labels("Cotton T-Shirt", "M", 100), quantity: 100, status: "held", held_reason: "More than 50 labels — waiting for someone to press Print.", requested_from: "threadflo_mobile", entity_type: "purchase", entity_id: "PO-1034", created_at: ago(1) });
  await print({ title: "Price tags – Dupattas", printer_id: tsc.id, template_id: product.id, template_snapshot: product.snapshot as never, payload: labels("Silk Dupatta", "Free", 40), quantity: 40, status: "completed", labels_printed: 40, attempt_count: 1, created_at: ago(24), started_at: ago(24), completed_at: ago(23) });

  const sync = (row: Partial<SyncJobRow>) => store.insert("sync_jobs", { business_id: businessId, category: "erp", direction: "push", request: { transport: "local_http", host: "127.0.0.1", port: 9000, method: "POST", path: "/" }, attempt_count: 1, ...row });
  await sync({ connection_id: tally.id, device_id: billing.id, operation: "create_purchase", title: "Purchase PO-1032 → Tally", entity_type: "purchase", entity_id: "PO-1032", status: "completed", created_at: ago(8), started_at: ago(8), completed_at: ago(8), claimed_by_device_id: billing.id, result: { summary: "Voucher 23981 created" } });
  await sync({ connection_id: success.id, device_id: ware.id, operation: "get_inventory", direction: "pull", category: "import", title: "Inventory ← Success", status: "running", is_idempotent: true, claimed_by_device_id: ware.id, claimed_at: ago(1), lease_expires_at: new Date(Date.now() + 3600_000).toISOString(), created_at: ago(1), started_at: ago(1) });
  await sync({ connection_id: tally.id, device_id: billing.id, operation: "create_sale", title: "Sales SI/0418 → Tally", entity_type: "sale", entity_id: "SI/0418", status: "failed", error_code: "tally_not_running", error_message: "Could not reach the system", error_detail: "connect ECONNREFUSED 127.0.0.1:9000", created_at: ago(12), started_at: ago(12), completed_at: ago(12), attempt_count: 3, claimed_by_device_id: billing.id });
  await sync({ connection_id: success.id, device_id: ware.id, operation: "stock_export", direction: "push", category: "export", title: "Stock update → Success", status: "queued", created_at: ago(20), next_attempt_at: new Date(Date.now() + 10 * 60_000).toISOString() });
  for (let i = 0; i < 12; i++) {
    const at = ago(30 + i * 25);
    await sync({ connection_id: tally.id, device_id: billing.id, operation: "create_sale", title: `Sales SI/0${405 + i} → Tally`, entity_type: "sale", entity_id: `SI/0${405 + i}`, status: "completed", created_at: at, started_at: at, completed_at: at, claimed_by_device_id: billing.id, result: { summary: `Voucher ${23970 - i} created` } });
  }

  const event = (title: string, minutes: number, tone: "healthy" | "neutral" = "healthy", kind = "demo") => store.insert("bridge_events", { business_id: businessId, kind, title, tone, created_at: ago(minutes) });
  await event("Warehouse PC connected", 62, "neutral");
  await event("Inventory imported from Success ERP", 13);
  await event("Purchase PO-1032 synced to Tally", 8);
  await event("100 product labels sent to OS print queue (simulated)", 2);
}

const CANNED: Record<string, (c: ErpConnectionRow) => string> = {
  health_check: (c) => `<ENVELOPE><BODY><DATA><COLLECTION><COMPANY NAME="${c.config.company || "Palki Textiles"}"><NAME>${c.config.company || "Palki Textiles"}</NAME></COMPANY></COLLECTION></DATA></BODY></ENVELOPE>`,
  get_ledgers: () => `<ENVELOPE><BODY><DATA><COLLECTION>${["Sales Accounts", "Purchase Accounts", "Output CGST", "Output SGST", "Output IGST", "Input CGST", "Input SGST", "Input IGST", "Cash", "Round Off", "Sundry Creditors"].map((n) => `<LEDGER NAME="${n}"><PARENT>Group</PARENT></LEDGER>`).join("")}</COLLECTION></DATA></BODY></ENVELOPE>`,
  create_sale: () => `<RESPONSE><CREATED>1</CREATED><ALTERED>0</ALTERED><ERRORS>0</ERRORS><LASTVCHID>${23983 + Math.floor(Math.random() * 10)}</LASTVCHID></RESPONSE>`,
};

/** Keeps demo devices online and completes their jobs a couple of seconds after claiming. */
export async function simulateDemoAgents(store: MemoryBridgeStore, businessId: string) {
  const devices = await store.select<BridgeDeviceRow>("bridge_devices", { business_id: businessId, revoked_at: null });
  const now = Date.now();
  for (const d of devices) {
    if (!(d.health as { demo?: boolean }).demo) continue;
    await store.update("bridge_devices", { business_id: businessId, id: d.id }, { last_seen_at: new Date().toISOString(), ...(d.discovery_requested_at && (!d.discovered_at || d.discovered_at < d.discovery_requested_at) ? { discovered_at: new Date().toISOString() } : {}) });
    const fresh = (await store.select<BridgeDeviceRow>("bridge_devices", { business_id: businessId, id: d.id }))[0];

    const claimedPrints = await store.select<PrintJobRow>("print_jobs", { business_id: businessId, claimed_by_device_id: d.id, status: ["claimed", "printing"] });
    for (const job of claimedPrints) {
      if (!job.claimed_at || new Date(job.claimed_at).getTime() < startedAt || now - new Date(job.claimed_at).getTime() < 2500) continue;
      const printer = (await store.select<PrinterRow>("printers", { business_id: businessId, id: job.printer_id }))[0];
      if (printer?.status === "offline") await reportPrintJob(fresh, job.id, { attempt: job.attempt_count, status: "failed", labelsPrinted: 0, errorCode: "printer_offline", errorDetail: "Printer reported offline by the spooler (demo)." });
      else await reportPrintJob(fresh, job.id, { attempt: job.attempt_count, status: "completed", labelsPrinted: job.quantity });
    }
    const running = await store.select<SyncJobRow>("sync_jobs", { business_id: businessId, claimed_by_device_id: d.id, status: "running" });
    for (const job of running) {
      if (!job.claimed_at || new Date(job.claimed_at).getTime() < startedAt || now - new Date(job.claimed_at).getTime() < 2500) continue;
      const conn = job.connection_id ? (await store.select<ErpConnectionRow>("erp_connections", { business_id: businessId, id: job.connection_id }))[0] : undefined;
      const canned = conn?.provider === "tally" ? (CANNED[job.operation] ?? CANNED.create_sale)(conn) : "";
      await reportSyncJob(fresh, job.id, { attempt: job.attempt_count, result: conn?.provider === "tally" ? { ok: true, status: 200, body: canned } : { ok: true, status: 200, files: [] } });
    }
    await poll(fresh, { waitSeconds: 0 });
  }
}
