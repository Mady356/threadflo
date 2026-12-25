import { randomInt } from "node:crypto";
import { friendlyError } from "./messages";
import { BridgeError, getSettings, isOnline, saveLabelNudge } from "./service";
import { getBridgeStore } from "./store";
import { checkBarcode, newCheckCode, nudgeAwayFrom, nudgeLayout, sameCheckCode, setupCheckLayout, type CutOffSide, type LabelNudge } from "./setup-check-model";
import type { BridgeContext, BridgeDeviceRow, PrintJobRow, PrinterRow } from "./types";

const ENTITY = "bridge_setup_check";
const SIDES = new Set<CutOffSide>(["left", "right", "top", "bottom"]);

export type SetupCheckView = {
  computer: { name: string; online: boolean } | null;
  printer: { id: string; name: string; online: boolean; nudge: LabelNudge } | null;
  /** Other label printers the owner can check instead. */
  otherPrinters: { id: string; name: string }[];
  label: { jobId: string; state: "waiting" | "printed" | "failed"; problem: string | null; confirmed: boolean; requestedAt: string } | null;
  done: boolean;
};

async function labelPrinters(ctx: BridgeContext) {
  const s = getBridgeStore();
  const [printers, devices, settings] = await Promise.all([
    s.select<PrinterRow>("printers", { business_id: ctx.businessId, archived_at: null }, { order: [{ column: "created_at" }] }),
    s.select<BridgeDeviceRow>("bridge_devices", { business_id: ctx.businessId, revoked_at: null }, { order: [{ column: "created_at" }] }),
    getSettings(ctx.businessId),
  ]);
  const labels = printers.filter((p) => p.purpose === "labels" && (p.language === "zpl" || p.language === "tspl"));
  const preferred = labels.find((p) => p.id === settings.defaultPrinters.productLabels) ?? labels[0] ?? null;
  return { labels, preferred, devices, settings };
}

async function latestCheck(ctx: BridgeContext, printerId: string) {
  return (await getBridgeStore().select<PrintJobRow>("print_jobs", { business_id: ctx.businessId, printer_id: printerId, entity_type: ENTITY }, { order: [{ column: "created_at", ascending: false }], limit: 1 }))[0] ?? null;
}

export async function getSetupCheck(ctx: BridgeContext, printerId?: string): Promise<SetupCheckView> {
  const { labels, preferred, devices, settings } = await labelPrinters(ctx);
  const printer = (printerId && labels.find((p) => p.id === printerId)) || preferred;
  const device = (printer && devices.find((d) => d.id === printer.device_id)) || devices.find((d) => isOnline(d)) || devices[0] || null;
  const job = printer ? await latestCheck(ctx, printer.id) : null;
  const state = !job ? null : job.status === "completed" ? "printed" as const : job.status === "failed" || job.status === "cancelled" ? "failed" as const : "waiting" as const;
  const confirmed = job?.operator_outcome === "printed";
  return {
    computer: device ? { name: device.name, online: isOnline(device) } : null,
    printer: printer ? { id: printer.id, name: printer.display_name, online: !!device && isOnline(device) && printer.status !== "offline" && printer.status !== "error", nudge: settings.labelNudge[printer.id] ?? { x: 0, y: 0 } } : null,
    otherPrinters: labels.filter((p) => p.id !== printer?.id).map((p) => ({ id: p.id, name: p.display_name })),
    label: job && state ? {
      jobId: job.id, state, confirmed, requestedAt: job.created_at,
      problem: state === "failed" ? friendlyError(job.error_code, { printer: printer?.display_name }).body : null,
    } : null,
    done: confirmed,
  };
}

/** Queues one bordered test label carrying a fresh code. It is a test job: no stock or barcode identity is involved. */
export async function printSetupCheck(ctx: BridgeContext, printerId?: unknown) {
  if (!ctx.canOperate) throw new BridgeError("You don't have permission to do that.", 403, "forbidden");
  const { labels, preferred, settings } = await labelPrinters(ctx);
  const printer = typeof printerId === "string" ? labels.find((p) => p.id === printerId) : preferred;
  if (!printer) throw new BridgeError("Add your label printer in Threadflo Bridge on the shop computer first.", 409, "no_printer");
  const prior = await latestCheck(ctx, printer.id);
  if (prior && ["queued", "claimed", "printing"].includes(prior.status) && Date.now() - Date.parse(prior.created_at) < 60_000)
    throw new BridgeError("A test label is already on its way to the printer.", 409, "setup_check_pending");
  const [width, height] = settings.productLabelPaper.split("x").map(Number);
  const layout = nudgeLayout(setupCheckLayout(width, height), settings.labelNudge[printer.id]);
  const code = newCheckCode(randomInt);
  const [job] = await getBridgeStore().insert<PrintJobRow>("print_jobs", {
    business_id: ctx.businessId,
    location_id: printer.location_id,
    kind: "test",
    title: "Setup check label",
    requested_by: ctx.userId || null,
    requested_by_name: ctx.userName,
    requested_from: "threadflo_web",
    printer_id: printer.id,
    template_id: null,
    template_snapshot: { name: "Setup check", width_mm: layout.widthMm, height_mm: layout.heightMm, gap_mm: layout.gapMm, elements: layout.elements },
    entity_type: ENTITY,
    entity_id: code,
    payload: [{ copies: 1, fields: { business_name: ctx.businessName, barcode: checkBarcode(code), text: "" } }],
    quantity: 1,
  });
  return { jobId: job.id };
}

/** The owner reads the code off the printed label, by camera or by typing. A match proves the whole loop. */
export async function confirmSetupCheck(ctx: BridgeContext, input: { jobId?: unknown; code?: unknown }) {
  if (!ctx.canOperate) throw new BridgeError("You don't have permission to do that.", 403, "forbidden");
  const s = getBridgeStore();
  const job = typeof input.jobId === "string" ? (await s.select<PrintJobRow>("print_jobs", { business_id: ctx.businessId, id: input.jobId, entity_type: ENTITY }, { limit: 1 }))[0] : null;
  if (!job || !job.entity_id) throw new BridgeError("That test label wasn't found. Print a new one.", 404, "not_found");
  if (!sameCheckCode(input.code, job.entity_id)) throw new BridgeError("That isn't the code on this test label. Check the six characters under the barcode.", 400, "setup_check_mismatch");
  if (job.operator_outcome === "printed") return { ok: true };
  await s.update("print_jobs", { business_id: ctx.businessId, id: job.id }, { operator_outcome: "printed", operator_reviewed_at: new Date().toISOString(), operator_reviewed_by: ctx.userId || null });
  await s.insert("bridge_events", { business_id: ctx.businessId, kind: "setup_check_passed", title: "Test label printed and read back", tone: "healthy", actor_user_id: ctx.userId || null, ref_type: "print_job", ref_id: job.id });
  return { ok: true };
}

/** "The border is cut off on the left" moves this printer's labels 1 mm right, up to 5 mm, for every later label. */
export async function nudgeSetupCheck(ctx: BridgeContext, input: { printerId?: unknown; side?: unknown; reset?: unknown }) {
  const { labels, settings } = await labelPrinters(ctx);
  const printer = typeof input.printerId === "string" ? labels.find((p) => p.id === input.printerId) : null;
  if (!printer) throw new BridgeError("That printer wasn't found.", 404, "not_found");
  const current = settings.labelNudge[printer.id] ?? { x: 0, y: 0 };
  if (input.reset !== true && !SIDES.has(input.side as CutOffSide)) throw new BridgeError("Choose which side is cut off.", 400);
  const next = input.reset === true ? { x: 0, y: 0 } : nudgeAwayFrom(current, input.side as CutOffSide);
  if (input.reset !== true && next.x === current.x && next.y === current.y)
    throw new BridgeError("This printer is already moved as far as Threadflo can move it. Check the label roll and the paper size in the printer's settings.", 409, "nudge_limit");
  await saveLabelNudge(ctx, printer.id, next);
  return { nudge: next };
}
