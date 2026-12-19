import { isConflictCode } from "@/lib/server/conflict-code";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { BridgeError, printJobAction, printJobView } from "./service";
import { getBridgeStore, type Filter } from "./store";
import type {
  BridgeContext,
  BridgeDeviceRow,
  PrinterRow,
  PrintJobRow,
} from "./types";

const pageSize = 40;
const order = [
  { column: "created_at", ascending: false },
  { column: "id", ascending: false },
];
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const timestamp =
  /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,6})?(?:Z|[+-]\d\d:\d\d)$/;
const testDocument = "bridge_test_print";
const isTest = (job: PrintJobRow) =>
  job.kind === "test" ||
  (job.kind === "document" && job.entity_type === testDocument);
const pending = ["held", "queued", "claimed", "printing", "failed"];

export async function desktopPrinters(device: BridgeDeviceRow) {
  const result = await getBridgeStore().select<PrinterRow>("printers", {
    business_id: device.business_id,
    device_id: device.id,
  });
  return result.filter(
    (p) =>
      !device.location_id ||
      !p.location_id ||
      device.location_id === p.location_id,
  );
}

export async function desktopPrintPage(
  device: BridgeDeviceRow,
  view: unknown,
  cursor: unknown,
) {
  if (view !== "pending" && view !== "history" && view !== "test")
    throw new BridgeError("Invalid queue view.");
  let edge: { at: string; id: string } | undefined;
  if (view === "test") {
    if (typeof cursor !== "string" || !uuid.test(cursor))
      throw new BridgeError("Invalid test job.");
  } else if (cursor !== "first") {
    const [at, id, extra] = typeof cursor === "string" ? cursor.split("|") : [];
    if (
      !at ||
      !id ||
      extra !== undefined ||
      !timestamp.test(at) ||
      !Number.isFinite(Date.parse(at)) ||
      !uuid.test(id)
    ) {
      throw new BridgeError("Invalid queue cursor.");
    }
    edge = { at, id };
  }
  const printers = await desktopPrinters(device);
  if (!printers.length) return { jobs: [], nextCursor: null };
  const printerById = new Map(printers.map((p) => [p.id, p]));
  const byScope: Filter = {
    business_id: device.business_id,
    printer_id: printers.map((p) => p.id),
    ...(device.location_id ? { location_id: device.location_id } : {}),
  };
  const filters =
    view === "test"
      ? [{ ...byScope, id: String(cursor) }]
      : view === "pending"
        ? [{ ...byScope, status: pending, operator_outcome: null }]
        : [
            { ...byScope, status: ["completed", "cancelled"] },
            {
              ...byScope,
              status: "failed",
              operator_outcome: { isNull: false },
            },
          ];
  const store = getBridgeStore();
  const rows = (
    await Promise.all(
      filters.map(async (filter) => {
        const read = (where: Filter) =>
          store.select<PrintJobRow>("print_jobs", where, {
            order,
            limit: pageSize + 1,
          });
        if (!edge) return read(filter);
        const [tied, older] = await Promise.all([
          read({ ...filter, created_at: edge.at, id: { lt: edge.id } }),
          read({ ...filter, created_at: { lt: edge.at } }),
        ]);
        return [...tied, ...older];
      }),
    )
  )
    .flat()
    .sort(
      (a, b) =>
        b.created_at.localeCompare(a.created_at) || b.id.localeCompare(a.id),
    );
  const page = (view === "test" ? rows.filter(isTest) : rows).slice(
    0,
    pageSize,
  );
  const last = page.at(-1);
  return {
    jobs: page.map((job) => {
      const printer = printerById.get(job.printer_id)!;
      return {
        ...printJobView(job, {
          printerById,
          deviceById: new Map([[device.id, device]]),
        }),
        printerArchived: Boolean(printer.archived_at),
        printKind: isTest(job) ? "test" : job.kind,
        reviewToken: job.updated_at,
        operatorOutcome: job.operator_outcome ?? null,
        requestedAt: job.created_at,
      };
    }),
    nextCursor:
      rows.length > pageSize && last ? `${last.created_at}|${last.id}` : null,
  };
}

export async function desktopPrintReview(
  ctx: BridgeContext,
  device: BridgeDeviceRow,
  input: Record<string, unknown>,
) {
  if (!ctx.canOperate || ctx.businessId !== device.business_id)
    throw new BridgeError(
      "You don't have permission to review this print job.",
      403,
    );
  const { id, token, operation } = input;
  if (
    typeof id !== "string" ||
    !uuid.test(id) ||
    typeof token !== "string" ||
    !timestamp.test(token) ||
    !["printed", "missing", "closed", "retryAll", "retryRemaining"].includes(
      String(operation),
    )
  ) {
    throw new BridgeError("Invalid print review.");
  }
  const s = getBridgeStore();
  const printers = await desktopPrinters(device);
  if (!printers.length)
    throw new BridgeError("Print job is not assigned to this computer.", 403);
  const scope: Filter = {
    id,
    business_id: device.business_id,
    printer_id: printers.map((p) => p.id),
    ...(device.location_id ? { location_id: device.location_id } : {}),
  };
  const [job] = await s.select<PrintJobRow>("print_jobs", scope, { limit: 1 });
  if (!job)
    throw new BridgeError("Print job is not assigned to this computer.", 403);
  if (job.updated_at !== token || job.operator_outcome)
    throw new BridgeError(
      "The job changed. Open it again to review the current status.",
      409,
    );
  if (operation === "retryAll" || operation === "retryRemaining") {
    if (
      job.status !== "failed" ||
      printers.find((p) => p.id === job.printer_id)?.archived_at
    )
      throw new BridgeError(
        "This job cannot be retried on its original printer.",
        409,
      );
    if (
      operation === "retryRemaining" &&
      !(job.labels_printed > 0 && job.labels_printed < job.quantity)
    )
      throw new BridgeError("There is no recorded partial batch.", 409);
    await printJobAction(
      ctx,
      id,
      "retry",
      operation === "retryRemaining" ? "remaining" : "all",
      { ...scope, updated_at: token, operator_outcome: null },
    );
    return { ok: true };
  }
  const allowed =
    job.status === "failed"
      ? ["printed", "closed"]
      : isTest(job) && job.status === "completed"
        ? ["printed", "missing"]
        : ["queued", "held"].includes(job.status)
          ? ["closed"]
          : [];
  if (!allowed.includes(String(operation)))
    throw new BridgeError(
      "This outcome is unavailable for the current job.",
      409,
    );
  const [reviewed] = await s.update(
    "print_jobs",
    {
      ...scope,
      status: job.status,
      operator_outcome: null,
      updated_at: token,
    },
    {
      operator_outcome: operation,
      operator_reviewed_at: new Date().toISOString(),
      operator_reviewed_by: ctx.userId,
      ...(["queued", "held"].includes(job.status)
        ? { status: "cancelled", lease_expires_at: null }
        : {}),
    },
  );
  if (!reviewed)
    throw new BridgeError(
      "The job changed. Open it again to review the current status.",
      409,
    );
  return { ok: true };
}

/** Read one page from the original print snapshot. Return only display fields. */
export async function desktopLabelPage(ctx: BridgeContext, device: BridgeDeviceRow, input: Record<string,unknown>) {
  if (!ctx.canOperate || ctx.businessId !== device.business_id) throw new BridgeError("Print review unavailable.",403);
  const {id,token,offset} = input;
  if (typeof id !== "string" || !uuid.test(id) || typeof token !== "string" || !timestamp.test(token) ||
      typeof offset !== "string" || !/^(0|[1-9]\d{0,4})$/.test(offset)) throw new BridgeError("Invalid original-label page.");
  const printers = (await desktopPrinters(device)).filter(p=>!p.archived_at);
  if (!printers.length) throw new BridgeError("Original printer unavailable.",403);
  const [job] = await getBridgeStore().select<PrintJobRow>("print_jobs", {
    business_id:ctx.businessId,id,printer_id:printers.map(p=>p.id),kind:"labels",
    ...(device.location_id ? {location_id:device.location_id}:{})
  },{limit:1});
  if (!job || job.updated_at !== token || !(job.status==="completed" || (job.status==="failed" && !job.operator_outcome)))
    throw new BridgeError("The job changed. Reopen the current job.",409);
  const start=Number(offset), end=Math.min(start+40,job.quantity);
  if (start>=job.quantity) throw new BridgeError("Original-label page out of range.");
  const labels: Array<{index:number; barcode:string; detail:string}> = [];
  let first=0;
  for (const row of job.payload) {
    const after=first+row.copies;
    for(let index=Math.max(start,first); index<Math.min(end,after); index++){
      labels.push({index,barcode:row.fields.barcode || "",detail:[row.fields.item_name,row.fields.colour,row.fields.size].filter(Boolean).join(" · ")});
    }
    first=after;
    if(first>=end) break;
  }
  return {labels,total:job.quantity,next:end<job.quantity ? end:null};
}

export async function desktopReprintLabels(ctx: BridgeContext, device: BridgeDeviceRow, input: Record<string,unknown>) {
  if (!ctx.canOperate || ctx.businessId !== device.business_id) throw new BridgeError("Print review unavailable.",403);
  const {id,token,selection} = input;
  if(typeof id!=="string" || !uuid.test(id) || typeof token!=="string" || !timestamp.test(token) ||
    typeof selection!=="string" || selection.length>5000 || !/^(?:[0-9a-f]{2})+$/.test(selection))
    throw new BridgeError("Invalid label selection.");
  const {data,error}=await createSupabaseAdminClient().rpc("bridge_reprint_selected_labels",{
    p_business:ctx.businessId,p_device:device.id,p_actor:ctx.userId,p_job:id,p_token:token,p_selection:selection
  });
  if(error) throw new BridgeError(error.code==="42501" ? "Original printer unavailable." :
    isConflictCode(error.code) ? "The job changed. Reopen it to review the original result." :
    "The reprint could not be confirmed. Check the queue or retry the same selection.",error.code==="42501" ? 403 : 409);
  return {jobId:data};
}
