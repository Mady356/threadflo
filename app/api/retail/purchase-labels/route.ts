import { bridgeRoute } from "@/lib/bridge/routes";
import { BridgeError, createPrintJob, getSettings } from "@/lib/bridge/service";
import { getBridgeStore } from "@/lib/bridge/store";
import type { PrintJobRow, PrinterRow } from "@/lib/bridge/types";
import { requireOperationalActor } from "@/lib/server/operational/authz";
import { assertCaptureAccess } from "@/lib/server/capture-access";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { UUID } from "@/lib/server/sales-workspace";
import { receiptPartitions } from "@/lib/threadflo/receipt-partitions";
import { productLabelV1, type ProductLabelPaper } from "@/lib/bridge/labels";
import { createHash } from "node:crypto";

const saleable = (unit: any) =>
  unit.status === "in_stock" &&
  Number(unit.quantity) > 0 &&
  !unit.metadata?.condition &&
  !unit.metadata?.reservation;
const scopeVersion = (units: { id: string }[]) =>
  createHash("sha256")
    .update(JSON.stringify(units.map((unit) => unit.id).sort()))
    .digest("hex");
function allScope(value: unknown) {
  if (
    value !== undefined &&
    value !== null &&
    value !== "receipt" &&
    value !== "all"
  )
    throw new BridgeError("Choose a supported label scope.", 400);
  return value === "all";
}

async function source(id: string) {
  if (!UUID.test(id)) throw new BridgeError("Choose a recorded purchase.");
  const actor = await requireOperationalActor(),
    db = createSupabaseAdminClient();
  const r = await db
    .from("purchase_invoice_receipts")
    .select("document,purchase_id,line_ids")
    .eq("business_id", actor.businessId)
    .eq("purchase_id", id)
    .maybeSingle();
  if (r.error || !r.data)
    throw new BridgeError("Recorded purchase unavailable.", 404);
  const doc = r.data.document;
  await assertCaptureAccess(
    db,
    actor,
    String(doc.h.company_entity_id),
    "invoice",
  );
  return { actor, db, doc, lineIds: r.data.line_ids as string[] };
}
async function issued(
  db: ReturnType<typeof createSupabaseAdminClient>,
  doc: any,
  id: string,
  revision: number,
  all = false,
) {
  if (
    !Number.isInteger(revision) ||
    revision < 0 ||
    revision > Number(doc.h.receipt_revision || 0)
  )
    throw new BridgeError("Choose an original receipt batch.", 400);
  let receivingEvent = "";
  if (revision > 0 && !all) {
    const event = await db
      .from("purchase_receiving_events")
      .select("id")
      .eq("purchase_id", id)
      .eq("revision", revision)
      .maybeSingle();
    if (event.error || !event.data)
      throw new BridgeError("Receipt batch unavailable.", 409);
    receivingEvent = event.data.id;
  }
  const result = await db
    .from("inventory_units")
    .select("id,barcode,sku,product_id,status,quantity,metadata")
    .eq("company_entity_id", String(doc.h.company_entity_id))
    .contains("metadata", { purchaseId: id })
    .limit(20001);
  if (result.error || (result.data?.length || 0) > 20000)
    throw new BridgeError(
      "Could not read the original issued identities. Review this receipt in Bridge.",
      409,
    );
  // Receipt rows survive ledger splits/returns. Derived rows keep the barcode, but only
  // the original UUID matches its immutable UF identity; this includes consumed rows.
  const rows = (result.data || []).filter(
    (u) =>
      String(u.metadata?.physicalIdentityVersion) === "1" &&
      u.barcode === `UF-${u.id}` &&
      (all ||
        (receivingEvent
          ? u.metadata?.receivingEvent === receivingEvent
          : !u.metadata?.receivingEvent)),
  );
  if (rows.length > 2000)
    throw new BridgeError(
      "This receipt needs a larger label batch workflow. No labels were queued.",
      409,
    );
  return rows;
}
/** The short code printed on each piece's label, by its permanent code. */
async function shortCodes(db: ReturnType<typeof createSupabaseAdminClient>, barcodes: string[]) {
  const codes = new Map<string, string>();
  for (let at = 0; at < barcodes.length; at += 200) {
    const { data, error } = await db.from("piece_codes").select("code,barcode").in("barcode", barcodes.slice(at, at + 200));
    if (error) throw new BridgeError("Could not read the pieces' label codes. No labels were queued. Try again.", 503);
    for (const row of data) codes.set(row.barcode, row.code);
  }
  if (barcodes.some((barcode) => !codes.has(barcode))) throw new BridgeError("Some pieces have no label code yet. No labels were queued.", 409);
  return codes;
}
export const GET = bridgeRoute(async (ctx, _body, _params, request) => {
  const id = new URL(request.url).searchParams.get("purchase") || "",
    { actor, db, doc, lineIds } = await source(id);
  if (actor.businessId !== ctx.businessId)
    throw new BridgeError("Business mismatch.", 403);
  const params = new URL(request.url).searchParams,
    all = allScope(params.get("scope")),
    requestedVersion = params.get("scopeVersion");
  if (requestedVersion && (!all || !/^[a-f0-9]{64}$/.test(requestedVersion)))
    throw new BridgeError("The original label scope could not be read.", 400);
  const revision = Number(params.get("receiptRevision") || 0),
    units = await issued(db, doc, id, revision, all),
    currentVersion = all ? scopeVersion(units.filter(saleable)) : undefined,
    version = requestedVersion || currentVersion,
    key = all
      ? `retail-label:${id}:all:${version}`
      : `retail-label:${id}${revision ? `:receipt:${revision}` : ""}`,
    prior = (
      await getBridgeStore().select<PrintJobRow>(
        "print_jobs",
        { business_id: ctx.businessId, idempotency_key: key },
        { limit: 1 },
      )
    )[0];
  if (all && requestedVersion && requestedVersion !== currentVersion && !prior)
    throw new BridgeError(
      "Remaining stock changed while a print request was unresolved. Check the original request and output in Bridge before starting another.",
      409,
    );
  const settings = await getSettings(ctx.businessId),
    standard = productLabelV1(settings.productLabelPaper);
  const eligible = prior
    ? all
      ? units.filter((unit) =>
          prior.payload.some((row) => row.fields.barcode === unit.barcode),
        )
      : units
    : units.filter(saleable);
  const layout = prior?.template_snapshot
    ? {
        widthMm: prior.template_snapshot.width_mm,
        heightMm: prior.template_snapshot.height_mm,
        gapMm: prior.template_snapshot.gap_mm,
        elements: prior.template_snapshot.elements,
      }
    : standard;
  const displayOrder = new Map<string, number>();
  doc.lines.forEach((line: any, index: number) => {
    receiptPartitions(line).forEach((part) => {
      const key = JSON.stringify([
        lineIds[index],
        part.colour,
        part.size || "",
      ]);
      if (!displayOrder.has(key)) displayOrder.set(key, displayOrder.size);
    });
  });
  const order = (unit: any) =>
    displayOrder.get(
      JSON.stringify([
        unit.metadata?.purchaseLineId,
        unit.metadata?.pieceColour || "",
        unit.metadata?.pieceSize || "",
      ]),
    ) ?? Number.MAX_SAFE_INTEGER;
  const displayed = all
    ? [...eligible].sort(
        (a, b) => order(a) - order(b) || a.barcode.localeCompare(b.barcode),
      )
    : eligible;
  const codes = await shortCodes(db, displayed.map((unit) => unit.barcode));
  return {
    paper: settings.productLabelPaper,
    job: prior || null,
    receiptRevision: revision,
    ...(all ? { scope: "all", scopeVersion: version } : {}),
    reference:
      doc.h.vchr && doc.h.vchr !== "Auto on confirmation"
        ? doc.h.vchr
        : doc.h.bill_no || id,
    locationId: doc.h.godown,
    layout,
    units: displayed.map((u) => {
      const line =
        doc.lines[lineIds.indexOf(u.metadata?.purchaseLineId)] ||
        doc.lines.find((l: { pid: string }) => l.pid === u.product_id);
      return {
        id: u.id,
        barcode: u.barcode,
        pieceCode: codes.get(u.barcode)!,
        name: line?.name || u.sku,
        code: line?.code || "",
        supplierCode: line?.supplierCode || "",
        colour: String(u.metadata?.pieceColour || ""),
        size: String(u.metadata?.pieceSize || ""),
      };
    }),
  };
});
export const POST = bridgeRoute(async (ctx, body) => {
  const id = String(body.purchaseId || ""),
    { actor, db, doc, lineIds } = await source(id);
  if (actor.businessId !== ctx.businessId)
    throw new BridgeError("Business mismatch.", 403);
  if (
    body.confirm !== true ||
    !UUID.test(String(body.requestId || "")) ||
    !Array.isArray(body.unitIds) ||
    !body.unitIds.length ||
    body.unitIds.length > 2000 ||
    body.unitIds.some((u) => !UUID.test(String(u))) ||
    new Set(body.unitIds).size !== body.unitIds.length
  )
    throw new BridgeError("Choose exact issued pieces and confirm printing.");
  const revision = Number(body.receiptRevision || 0),
    all = allScope(body.scope),
    units = await issued(db, doc, id, revision, all),
    selected = units.filter((u) => (body.unitIds as string[]).includes(u.id));
  if (all && !/^[a-f0-9]{64}$/.test(String(body.scopeVersion || "")))
    throw new BridgeError(
      "Reload the remaining issued identities before printing.",
      400,
    );
  if (selected.length !== body.unitIds.length)
    throw new BridgeError(
      "Choose exact issued pieces from this receipt batch. No labels were queued.",
      409,
    );
  const codes = await shortCodes(db, selected.map((unit) => unit.barcode));
  const labels = selected
    .sort((a, b) => a.barcode.localeCompare(b.barcode))
    .map((u) => {
      const line =
        doc.lines[lineIds.indexOf(u.metadata?.purchaseLineId)] ||
        doc.lines.find((l: { pid: string }) => l.pid === u.product_id);
      return {
        copies: 1,
        fields: {
          barcode: u.barcode,
          piece_code: codes.get(u.barcode)!,
          item_name: String(line?.name || "Item"),
          item_code: String(line?.code || ""),
          sku: String(line?.code || ""),
          size: String(u.metadata?.pieceSize || ""),
          colour: String(u.metadata?.pieceColour || ""),
        },
      };
    });
  const key = all
      ? `retail-label:${id}:all:${body.scopeVersion}`
      : `retail-label:${id}${revision ? `:receipt:${revision}` : ""}`,
    prior = (
      await getBridgeStore().select<PrintJobRow>(
        "print_jobs",
        { business_id: ctx.businessId, idempotency_key: key },
        { limit: 1 },
      )
    )[0];
  const check = (job: PrintJobRow) => {
    const frozen = job.payload.map((row) => ({
        copies: row.copies,
        barcode: row.fields.barcode,
      })),
      requested = labels.map((row) => ({
        copies: row.copies,
        barcode: row.fields.barcode,
      }));
    if (
      job.entity_id !== id ||
      JSON.stringify(frozen) !== JSON.stringify(requested) ||
      (body.printerId && job.printer_id !== body.printerId)
    )
      throw new BridgeError(
        "Print request changed. Check the original job before printing again.",
        409,
      );
  };
  if (prior) {
    check(prior);
    return { job: prior, duplicate: true };
  }
  if (all && body.scopeVersion !== scopeVersion(units.filter(saleable)))
    throw new BridgeError(
      "Remaining stock changed after review. No new labels were queued. Keep the original request and check its state before printing again.",
      409,
    );
  if (
    selected.some(
      (u) =>
        u.status !== "in_stock" ||
        Number(u.quantity) <= 0 ||
        u.metadata?.condition ||
        u.metadata?.reservation,
    )
  )
    throw new BridgeError(
      "Some selected pieces are no longer eligible. Reload the issued labels before printing.",
      409,
    );
  const location = String(doc.h.godown || ""),
    store = getBridgeStore(),
    printers = await store.select<PrinterRow>("printers", {
      business_id: ctx.businessId,
      archived_at: null,
    }),
    settings = await getSettings(ctx.businessId);
  const eligible = printers.filter(
    (p) => p.location_id === location && p.purpose === "labels",
  );
  const printer = body.printerId
    ? eligible.find((p) => p.id === body.printerId)
    : eligible.find((p) => p.id === settings.defaultPrinters.productLabels) ||
      eligible[0];
  if (!printer)
    throw new BridgeError(
      "Choose a label printer assigned to this receipt location in Bridge.",
      403,
    );
  const result = await createPrintJob(ctx, {
    kind: "labels",
    labels,
    locationId: location,
    entityType: "purchase",
    entityId: id,
    printerId: printer.id,
    title: `Purchase labels · ${doc.h.bill_no}`,
    idempotencyKey: key,
    expectedLayout: body.expectedLayout,
    productLabelPaper: body.productLabelPaper as
      ProductLabelPaper | undefined,
  });
  check(result.job);
  return result;
});
