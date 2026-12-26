import type {IssueOrderGroup} from './orders';
import {productionOutputVariant} from './output-variant';
export const jobReceiptReference = (id: string) =>
  "JR/" + id.replaceAll("-", "").toUpperCase();

/** One physical handover, append-only events. Planning is separate. */
export type Material = {
  id: string;
  stockId: string;
  productId: string;
  name: string;
  code: string;
  unit: string;
  quantity: number;
  used: number;
  unused: number;
  scrap: number;
  loss: number;
  short?: number;
  orderGroupId?: string;
  orderItemId?: string;
};
export type Output = {
  id: string;
  productId: string;
  name: string;
  code: string;
  unit: string;
  quantity: number;
  returned: number;
  accepted: number;
  lost: number;
  orderGroupId?: string;
  orderGroupIds?: string[];
  allocationStatus?: 'unresolved';
  orderItemId?: string;
};
export type Agreement = {
  status: "to_agree" | "agreed";
  rate: number | null;
  basis: "accepted" | "fixed";
  due: "acceptance" | "completion" | "approval";
  approved: number;
  version: number;
};
/** What the karigar asked for. It is never payable until an authorised person approves it as the Agreement. */
export type RateQuote = {
  rate: number;
  basis: Agreement["basis"];
  note?: string;
  by: string;
  byName?: string;
  at: string;
};
/** Lost or spoiled material. Who recorded it and why is kept with the job. */
export type MaterialWriteOff = {
  id: string;
  inputId: string;
  name: string;
  quantity: number;
  unit: string;
  reason: string;
  note?: string;
  by: string;
  byName?: string;
  at: string;
};
export const LOSS_REASONS = ["Spoiled in work", "Lost by karigar", "Lost on the way", "Other"] as const;
export type Job = {
  id: string;
  revision: number;
  entity: string;
  reference: string;
  worker: string;
  process: string;
  source: string;
  due: string;
  instructions: string;
  references: string[];
  notes: string;
  mode: "same" | "different";
  inputs: Material[];
  outputs: Output[];
  rate: Agreement;
  quote?: RateQuote;
  writeOffs?: MaterialWriteOff[];
  paid: number;
  /** Credit from separately issued worker advances. */
  advanceApplied?: number;
  status: "draft" | "active" | "completed" | "discarded";
  createdAt: string;
  completedAt: string | null;
  parentId?: string;
  alterationId?: string;
  salesLineId?: string;
  salesVisitId?: string;
  receiptMode?: "single" | "grouped";
  receiptReconciliation?: 'closed' | 'incremental';
  /** Opt-in only for new issues. Historical final-receipt contracts stay intact. */
  receiptWorkflowVersion?: 2;
  receiptId?: string;
  finalizedAt?: string;
  costSummary?: { materials: number; jobWork: number; total: number };
  orderGroups?: IssueOrderGroup[];
  name?: string;
  issueDate?: string;
};
export type Stock = {
  id: string;
  product_id: string;
  company_entity_id: string;
  location_id: string;
  quantity: number;
  status: string;
  sku: string;
  barcode?: string | null;
  cost_price?: number | null;
  selling_price?: number | null;
  component_id?: string | null;
  metadata: Record<string, any>;
};
export type Command = {
  id: string;
  operationId: string;
  revision: number;
  action:
    | "save"
    | "discard"
    | "issue"
    | "receive"
    | "finalize"
    | "accept"
    | "rework"
    | "rework_return"
    | "loss"
    | "reconcile"
    | "rate"
    | "payment"
    | "worker_advance"
    | "allocate_worker_advance"
    | "move"
    | "revise"
    | "worker"
    | "assign"
    | "update_worker"
    | "approve_charges"
    | "add_issue"
    | "material_loss_review"
    | "write_off_material"
    | "quote_rate";
  document?: Job;
  payload: Record<string, any>;
};
export type Context = {
  now: string;
  actor: string;
  /** Server-read display name, kept beside the immutable actor ID. */
  actorName?: string;
  role: string;
  stocks: Stock[];
  products: {
    id: string;
    title: string;
    business_product_code?: string;
    metadata?: Record<string,unknown>;
    piece_serial?: string | null;
  }[];
  locations: string[];
  locationEntities?: Record<string, string>;
  workers: string[];
  /** Server-verified future output identity; absent for every legacy request. */
  outputIdentity?: (output:string,location:string,piece:number)=>{id:string;barcode:string};
};
export type Effect = {
  job: Job | null;
  stocks: { before: Stock | null; after: Stock }[];
  movements: Record<string, unknown>[];
  event: {
    id: string;
    action: string;
    actor: string;
    at: string;
    payload: Record<string, unknown>;
  };
  receipt?: Record<string, unknown>;
  issue?: Record<string, unknown>;
  payment?: Record<string, unknown>;
  worker?: Record<string, unknown>;
  review?: Record<string, unknown>;
  outputIdentityReview?: Record<string, unknown>;
  products?: {id:string;title:string;code:string;stage:'wip'|'finished';unit:string;photo?:string}[];
};
export function demand(ok: unknown, message: string): asserts ok {
  if (!ok) throw Error(message);
}
export const amount = (n: number) => Math.round(n * 100) / 100;
export function quantity(value: unknown, unit: string, zero = false) {
  const n = Number(value);
  demand(
    Number.isFinite(n) && (zero ? n >= 0 : n > 0),
    "Enter a valid quantity",
  );
  demand(
    Math.abs(n * 1000 - Math.round(n * 1000)) < 1e-6,
    "Use at most three decimal places",
  );
  if (
    !["m", "mtr", "metre", "meter", "kg", "g", "litre", "l"].includes(
      unit.toLowerCase(),
    )
  )
    demand(Number.isInteger(n), "Pieces and spools require whole quantities");
  return Math.round(n * 1000) / 1000;
}
export function grouped(rows: { quantity: number; unit: string }[]) {
  const totals = new Map<string, number>();
  rows.forEach((r) =>
    totals.set(r.unit, (totals.get(r.unit) || 0) + r.quantity),
  );
  return (
    Array.from(totals)
      .filter(([, n]) => n > 0)
      .map(([unit, n]) => `${Math.round(n * 1000) / 1000} ${unit}`)
      .join(" · ") || "No quantities"
  );
}
export function outstanding(job: Job) {
  if(job.receiptMode==='grouped')return job.inputs.map(input=>({...input,quantity:materialRemaining(input),returned:input.unused,accepted:input.unused,lost:input.loss}));
  return job.outputs.map((o) => ({
    ...o,
    quantity: Math.max(0, o.quantity - o.returned),
  }));
}
export function heldStock(job: Job, stocks: Stock[]) {
  return stocks.filter(
    (s) =>
      s.metadata.productionJob === job.id &&
      s.metadata.condition === "held" &&
      s.quantity > 0,
  );
}
export function materialRemaining(m: Material) {
  return (
    Math.round((m.quantity - m.used - m.unused - m.scrap - m.loss - (m.short || 0)) * 1000) /
    1000
  );
}
export function isComplete(job: Job, stocks: Stock[]) {
  return (
    // Issue custody can close without fulfilling the whole linked plan. Planning
    // fulfilment is tracked across issues, never inferred from unused returns.
    (job.receiptWorkflowVersion !== 2 || job.inputs.every(m => m.used === 0) || job.outputs.some(o => o.returned > 0)) &&
    (job.receiptMode==='grouped'||job.outputs.length > 0) &&
    job.outputs.every((o) => o.returned === o.quantity) &&
    !stocks.some(
      (s) =>
        s.metadata.productionJob === job.id &&
        s.quantity > 0 &&
        (s.metadata.condition === "held" || s.metadata.rework),
    ) &&
    ((job.mode === "same"&&job.receiptMode!=='grouped') || job.inputs.every((m) => materialRemaining(m) === 0))
  );
}
export function charges(job: Job) {
  if (job.receiptMode === "single" && !job.finalizedAt) return null;
  if (job.rate.status !== "agreed" || job.rate.rate === null) return null;
  return amount(
    job.rate.basis === "accepted"
      ? job.outputs.reduce((n, o) => n + o.accepted, 0) * job.rate.rate
      : job.status === "completed"
        ? job.rate.rate
        : 0,
  );
}
/** What the karigar's asked rate comes to for the work received so far. */
export function quotedCharges(job: Job) {
  if (!job.quote) return null;
  return amount(job.quote.basis === "accepted"
    ? job.outputs.reduce((n, o) => n + o.accepted, 0) * job.quote.rate
    : job.quote.rate);
}
export function approvedCharges(job: Job) {
  const recognised = charges(job);
  if (recognised === null) return null;
  return job.rate.due === "approval"
      ? Math.min(recognised, job.rate.approved)
      : job.rate.due === "completion" && job.status !== "completed"
        ? 0
        : recognised;
}
export function validWorkerAmount(value: unknown) {
  return (typeof value === "number" || typeof value === "string") &&
    /^\d{1,12}(?:\.\d{1,2})?$/.test(String(value)) && Number(value) > 0;
}
export function payable(job: Job) {
  const due = approvedCharges(job);
  return due === null ? null : amount(Math.max(0, due - job.paid - (job.advanceApplied ?? 0)));
}
export function blankJob(id: string, entity: string, now: string): Job {
  return {
    id,
    revision: 0,
    entity,
    reference: `JI/${id.replaceAll("-", "").slice(0, 16).toUpperCase()}`,
    worker: "",
    process: "",
    source: "",
    due: "",
    instructions: "",
    references: [],
    notes: "",
    mode: "same",
    inputs: [],
    outputs: [],
    rate: {
      status: "to_agree",
      rate: null,
      basis: "accepted",
      due: "approval",
      approved: 0,
      version: 1,
    },
    paid: 0,
    status: "draft",
    createdAt: now,
    completedAt: null,
  };
}
export function repeatJob(old: Job, id: string, now: string) {
  const j = blankJob(id, old.entity, now);
  return {
    ...j,
    worker: old.worker,
    process: old.process,
    source: old.source,
    instructions: old.instructions,
    references: [...old.references],
    mode: old.mode,
    inputs: old.inputs.map((m) => ({
      ...m,
      used: 0,
      unused: 0,
      scrap: 0,
      loss: 0,
    })),
    outputs: old.outputs.map((o) => ({
      ...o,
      returned: 0,
      accepted: 0,
      lost: 0,
    })),
    parentId: old.id,
  };
}
export function meaningful(job: Job) {
  return Boolean(
    job.worker || job.inputs.length || job.instructions || job.outputs.length,
  );
}
export function applyProduction(
  current: Job | null,
  command: Command,
  context: Context,
  uuid: () => string,
): Effect {
  const c = command,
    p = c.payload || {},
    now = context.now;
  let job = current ? structuredClone(current) : null;
  const working = context.stocks.map((s) => ({
    ...s,
    metadata: { ...s.metadata },
  }));
  const changes = new Map<string, { before: Stock | null; after: Stock }>();
  const effect: Effect = {
    job,
    stocks: [],
    movements: [],
    event: {
      id: c.operationId,
      action: c.action,
      actor: context.actor,
      at: now,
      payload: structuredClone(p),
    },
  };
  const manager = ["owner", "admin", "manager"].includes(context.role);
  const recordedBy = () => ({ by: context.actor, ...(context.actorName ? { byName: context.actorName } : {}), at: now });
  /** Anyone doing the work may write down what the karigar asked for. */
  function quoted(raw: any): RateQuote {
    const rate = Number(raw?.rate), note = String(raw?.note || "").trim();
    demand(raw && String(raw.rate ?? "").trim() !== "" && Number.isFinite(rate) && rate > 0 && rate <= 1e9 && amount(rate) === rate,
      "Enter the rate the karigar asked for");
    demand(["accepted", "fixed"].includes(raw.basis), "Choose each piece or the whole job");
    demand(note.length <= 500, "Keep the note under 500 letters");
    const same = current?.quote && current.quote.rate === rate && current.quote.basis === raw.basis && (current.quote.note || "") === note;
    return same ? current!.quote! : { rate, basis: raw.basis, ...(note ? { note } : {}), ...recordedBy() };
  }
  /** Physical loss leaves stock now, with its reason and the person who recorded it. */
  function writeOff(material: Material, n: number, rawReason: unknown, rawNote: unknown) {
    const reason = String(rawReason || "").trim(), note = String(rawNote || "").trim();
    demand(reason.length >= 3 && reason.length <= 200, "Choose why it was lost or spoiled");
    demand(note.length <= 500, "Keep the note under 500 letters");
    demand(Math.round(n * 1000) <= Math.round(materialRemaining(material) * 1000), "Lost or spoiled is more than what is still with the karigar");
    const source = get(material.stockId);
    demand(source.status === "in_production" && source.metadata.productionJob === job!.id, "Material custody changed");
    demand(source.metadata.ownership !== "customer" && !source.metadata.salesLine,
      "This belongs to a customer. Settle it with the customer in Sales; it cannot be written off here");
    move(source, n, source.location_id, "archived", { ...source.metadata, condition: "lost", lossReason: reason }, "adjustment");
    material.loss = Math.round((material.loss + n) * 1000) / 1000;
    const record: MaterialWriteOff = { id: uuid(), inputId: material.id, name: material.name, quantity: n, unit: material.unit,
      reason, ...(note ? { note } : {}), ...recordedBy() };
    job!.writeOffs = [...(job!.writeOffs || []), record];
    return record;
  }
  function location(id: string) {
    demand(context.locations.includes(id), "Location is not authorised");
  }
  function product(id: string) {
    const found = context.products.find((v) => v.id === id);
    demand(found, "Product is not available in this business");
    return found;
  }
  function get(id: string) {
    const s = working.find((v) => v.id === id);
    demand(s, "Stock identity changed; reload availability");
    location(s.location_id);
    return s;
  }
  function save(s: Stock) {
    const previous = changes.get(s.id);
    changes.set(s.id, {
      before: previous
        ? previous.before
        : context.stocks.find((v) => v.id === s.id) || null,
      after: structuredClone(s),
    });
  }
  function split(
    s: Stock,
    n: number,
    destination: string,
    status: string,
    metadata: Record<string, any>,
  ) {
    location(destination);
    quantity(n, String(s.metadata.unit || "pcs"));
    demand(
      n <= s.quantity,
      "Stock changed: entered quantity exceeds this exact stock identity",
    );
    if (product(s.product_id).piece_serial)
      demand(n === 1, "A unique piece cannot be split or duplicated");
    s.quantity = Math.round((s.quantity - n) * 1000) / 1000;
    if (s.quantity === 0) s.status = "archived";
    save(s);
    const copy: Stock = {
      ...s,
      id: uuid(),
      quantity: n,
      location_id: destination,
      company_entity_id:
        context.locationEntities?.[destination] || s.company_entity_id,
      status: status === "in_stock" && metadata.salesLine ? "reserved" : status,
      metadata: {
        ...metadata,
        originStockId: s.metadata.originStockId || s.id,
      },
    };
    working.push(copy);
    changes.set(copy.id, { before: null, after: structuredClone(copy) });
    return copy;
  }
  function move(
    s: Stock,
    n: number,
    to: string,
    status = s.status,
    metadata = s.metadata,
    kind = "transfer",
  ) {
    n = quantity(n, String(s.metadata.unit || "pcs"));
    const from = s.location_id;
    const result = split(s, n, to, status, metadata);
    effect.movements.push({
      id: uuid(),
      product_id: s.product_id,
      from_location_id: from,
      to_location_id: to,
      from_entity_id: s.company_entity_id,
      to_entity_id: result.company_entity_id,
      movement_type: kind,
      quantity: n,
      reason: p.reason || c.action,
      related_entity_type: "production_job",
      related_entity_id: job?.id || null,
      authorized_by: context.actor,
      created_by: context.actor,
    });
    return result;
  }
  if (c.action === "worker") {
    demand(manager, "An authorised manager must create a worker");
    const name = String(p.name || "").trim();
    const phone = String(p.phone || "").trim();
    demand(name.length >= 2 && name.length <= 120, "Enter the worker's name");
    demand(/^[+\d ()-]{7,24}$/.test(phone) && phone.replace(/\D/g, "").length >= 7, "Enter the worker's phone number");
    const workTypes = [...new Set((Array.isArray(p.workTypes) ? p.workTypes : [p.workType]).map((value: unknown) => String(value || "").trim()).filter(Boolean))];
    demand(workTypes.length > 0 && workTypes.length <= 12 && workTypes.every(value => value.length >= 2 && value.length <= 120), "Choose valid worker work types");
    const workType = workTypes[0];
    demand(workType.length >= 2 && workType.length <= 120, "Enter the worker's type of work");
    effect.worker = {
      id: c.id,
      name,
      phone: phone || null,
      party_type: "karigar",
      metadata: {
        defaultWorkType: workType,
        workTypes,
        creationOperation: c.operationId,
      },
    };
    effect.job = null;
  } else if (c.action === "move") {
    location(p.from);
    location(p.to);
    demand(p.from !== p.to, "Pick a different destination");
    demand(Array.isArray(p.lines) && p.lines.length, "Choose stock to move");
    const seen = new Set<string>();
    for (const l of p.lines) {
      demand(!seen.has(l.stockId), "Duplicate stock line");
      seen.add(l.stockId);
      const s = get(l.stockId);
      demand(s.location_id === p.from, "Source location changed");
      demand(
        ["in_stock", "reserved", "damaged"].includes(s.status),
        "This stock is not eligible for a completed move",
      );
      move(s, quantity(l.quantity, String(s.metadata.unit || "pcs")), p.to);
    }
    effect.job = null;
  } else {
    demand(c.id === job?.id || !job, "Job identity changed");
    demand(
      (job?.revision || 0) === c.revision,
      "Job changed. Reload before recording this action",
    );
    if (c.action === "save") {
      demand(
        !job || job.status === "draft",
        "Recorded work cannot be overwritten by a draft",
      );
      demand(
        c.document?.id === c.id && c.document.revision === c.revision,
        "Draft identity changed",
      );
      const receiptMode = job?.receiptMode, receiptReconciliation=job?.receiptReconciliation, receiptWorkflowVersion=job?.receiptWorkflowVersion;
      job = structuredClone(c.document);
      if (receiptMode === "single"||receiptMode==='grouped') job.receiptMode = receiptMode;
      if(receiptReconciliation)job.receiptReconciliation=receiptReconciliation;
      if(receiptWorkflowVersion)job.receiptWorkflowVersion=receiptWorkflowVersion;
      demand(!job.receiptWorkflowVersion||job.receiptWorkflowVersion===2&&job.receiptMode==='grouped','Invalid receipt workflow version');
      demand(!job.receiptReconciliation||job.receiptReconciliation==='closed'||job.receiptWorkflowVersion===2&&job.receiptReconciliation==='incremental','Invalid source reconciliation');
      demand(!job.receiptMode||['single','grouped'].includes(job.receiptMode),'Invalid receipt workflow');
      demand(job.receiptMode!=='grouped'||Boolean(job.orderGroups?.length),'Grouped receipts require Production Orders');
      demand(job.status === "draft" && job.paid === 0 && (job.advanceApplied ?? 0) === 0, "Invalid draft state");
      demand(meaningful(job), "Untouched drafts are not saved");
      demand(
        job.inputs.length <= 100 && job.outputs.length <= 100,
        "Too many lines",
      );
      job.inputs = job.inputs.map((m) => ({
        ...m,
        used: 0,
        unused: 0,
        scrap: 0,
        loss: 0,
        short: 0,
      }));
      job.outputs = job.outputs.map((o) => ({
        ...o,
        returned: 0,
        accepted: 0,
        lost: 0,
      }));
      job.rate.approved = 0;
      delete job.writeOffs;
      if (job.quote) job.quote = quoted(job.quote); else delete job.quote;
      job.completedAt = null;
      if(job.orderGroups){
        demand(!job.issueDate||/^\d{4}-\d{2}-\d{2}$/.test(job.issueDate)&&Number.isFinite(Date.parse(job.issueDate)),'Choose a valid issue date');
        demand(job.orderGroups.length>0&&job.orderGroups.length<=20,'Choose production orders');
        demand(new Set(job.orderGroups.map(g=>g.orderId)).size===job.orderGroups.length,'Duplicate production order');
        demand(new Set(job.orderGroups.map(g=>g.id)).size===job.orderGroups.length,'Duplicate order section');
        for(const line of [...job.inputs,...job.outputs]){
          const group=job.orderGroups.find(g=>g.id===line.orderGroupId);
          demand(group,'Every physical line needs its production order section');
          demand(!line.orderItemId||group.snapshot.items.some(i=>i.id===line.orderItemId),'Planned item changed');
        }
      }
      // Receipt/finalization facts can only be established by recorded commands.
      delete job.receiptId;
      delete job.finalizedAt;
      delete job.costSummary;
    } else {
      demand(job, "Save the job before recording work");
      if (c.action === "discard") {
        demand(job.status === "draft", "Historical jobs cannot be discarded");
        job.status = "discarded";
      } else if (c.action === "issue") {
        demand(job.status === "draft", "This issue has already been recorded");
        location(job.source);
        demand(
          context.workers.includes(job.worker),
          "Choose an authorised worker",
        );
        demand(job.process.trim(), "Choose a work step");
        demand(job.inputs.length > 0, "Select items to send");
        demand(job.receiptWorkflowVersion!==2 || job.inputs.every(input=>job!.orderGroups?.some(group=>group.id===input.orderGroupId&&group.snapshot.items.some(item=>item.id===input.orderItemId))), 'Every incremental issue material needs an exact original planned item');
        demand(
          new Set(job.inputs.map((m) => m.id)).size === job.inputs.length,
          "Duplicate issue line identity",
        );
        demand(new Set(job.inputs.map(m=>`${m.orderGroupId||''}:${job!.receiptWorkflowVersion===2 ? `${m.orderItemId||''}:` : ''}${m.stockId}`)).size===job.inputs.length,'Duplicate stock in the same order section');
        // All order sections compete for the same physical source. Validate the
        // total first; the existing deterministic stock-CAS commit protects races.
        const allocated=new Map<string,number>();
        for(const m of job.inputs)allocated.set(m.stockId,(allocated.get(m.stockId)||0)+quantity(m.quantity,m.unit));
        for(const [id,n] of allocated)demand(Math.round(n*1000)<=Math.round(get(id).quantity*1000),'Combined production orders exceed available stock');
        if (job.mode === "same"&&job.receiptMode!=='grouped')
          job.outputs = job.inputs.map((m) => ({
            id: m.id,
            productId: m.productId,
            name: m.name,
            code: m.code,
            unit: m.unit,
            quantity: m.quantity,
            returned: 0,
            accepted: 0,
            lost: 0,
            orderGroupId: m.orderGroupId,
            orderItemId: m.orderItemId,
          }));
        demand(job.receiptMode==='grouped'||job.outputs.length > 0, "Define expected output");
        demand(
          new Set(job.outputs.map((o) => o.id)).size === job.outputs.length,
          "Duplicate output identity",
        );
        for (const o of job.outputs) {
          product(o.productId);
          quantity(o.quantity, o.unit);
        }
        for (const m of job.inputs) {
          const s = get(m.stockId);
          demand(
            s.product_id === m.productId && s.location_id === job.source,
            "Selected variant or source changed",
          );
          demand(
            ((s.status === "in_stock" && !s.metadata.reservation) ||
              (s.status === "reserved" &&
                job.salesLineId === s.metadata.salesLine &&
                job.salesVisitId === s.metadata.salesVisit)) &&
              !s.metadata.condition &&
              !s.metadata.rework,
            "Only eligible available stock can be sent",
          );
          demand(
            m.unit === (s.metadata.unit || "pcs"),
            "Stock unit changed; reload the exact identity",
          );
          quantity(m.quantity, m.unit);
          const custody = move(
            s,
            m.quantity,
            job.source,
            "in_production",
            {
              ...s.metadata,
              productionJob: job.id,
              inputId: m.id,
              worker: job.worker,
            },
            "job_issue",
          );
          m.stockId = custody.id;
        }
        job.status = "active";
        effect.issue = {
          id: uuid(),
          job_id: job.id,
          slip_number: job.reference,
          issued_to_party_id: job.worker,
          product_id: job.inputs[0].productId,
          quantity:
            new Set(job.inputs.map((m) => m.unit)).size === 1
              ? job.inputs.reduce((n, m) => n + m.quantity, 0)
              : null,
          workspace_lines: job.inputs,
          instructions: job.instructions,
          expected_return_date: job.due || null,
          issued_by: context.actor,
          issue_date: job.issueDate || now.slice(0, 10),
        };
      } else {
        demand(
          ["active", "completed"].includes(job.status),
          "Issue this job first",
        );
        if (c.action === "add_issue") {
          demand(job.receiptWorkflowVersion!==2, 'Create a new linked Job Issue for additional material; original incremental source allocations cannot be amended');
          demand(
            job.status === "active",
            "Completed work needs a new linked job, not another issue against a settled agreement",
          );
          location(p.source);
          demand(
            Array.isArray(p.lines) && p.lines.length > 0,
            "Choose additional materials",
          );
          const seen = new Set<string>();
          const added: Material[] = [];
          for (const line of p.lines) {
            demand(!seen.has(line.stockId), "Duplicate stock identity");
            seen.add(line.stockId);
            const s = get(line.stockId),
              prod = product(s.product_id),
              unit = String(s.metadata.unit || "pcs"),
              n = quantity(line.quantity, unit);
            demand(
              s.location_id === p.source &&
                s.status === "in_stock" &&
                !s.metadata.condition &&
                !s.metadata.reservation &&
                !s.metadata.rework,
              "Only available stock at the selected source can be sent",
            );
            const id = uuid(),
              custody = move(
                s,
                n,
                p.source,
                "in_production",
                {
                  ...s.metadata,
                  productionJob: job.id,
                  inputId: id,
                  worker: job.worker,
                },
                "job_issue",
              );
            const m: Material = {
              id,
              stockId: custody.id,
              productId: s.product_id,
              name: prod.title,
              code: s.sku,
              unit,
              quantity: n,
              used: 0,
              unused: 0,
              scrap: 0,
              loss: 0,
            };
            job.inputs.push(m);
            added.push(m);
            if (job.mode === "same")
              job.outputs.push({
                id,
                productId: m.productId,
                name: m.name,
                code: m.code,
                unit,
                quantity: n,
                returned: 0,
                accepted: 0,
                lost: 0,
              });
          }
          effect.issue = {
            id: uuid(),
            job_id: job.id,
            slip_number: `${job.reference}/${c.operationId.slice(0, 8)}`,
            issued_to_party_id: job.worker,
            product_id: added[0].productId,
            quantity:
              new Set(added.map((m) => m.unit)).size === 1
                ? added.reduce((n, m) => n + m.quantity, 0)
                : null,
            workspace_lines: added,
            instructions: job.instructions,
            expected_return_date: job.due || null,
            issued_by: context.actor,
            issue_date: now.slice(0, 10),
          };
        } else if (c.action === "receive"&&job.receiptMode==='grouped') {
          location(p.location);
          demand(context.locationEntities?.[p.location]===job.entity,'Receive into a location in this store');
          demand(Array.isArray(p.materials)&&Array.isArray(p.outputs)&&p.outputs.length<=100,'Review received items and materials');
          const incremental=job.receiptWorkflowVersion===2;
          demand(!incremental||p.version===2,'Reload the incremental receipt form');
          demand(!incremental || p.outputs.length > 0 || p.materials.some((line:any)=>Number(line.unused)>0||Number(line.lost)>0) && p.materials.every((line:any)=>Number(line.used||0)===0), 'Add the finished items this material was used for, or enter only what came back');
          const closed=!incremental&&(job.receiptReconciliation==='closed'||p.reconciliation==='closed');
          const allocation=(raw:unknown,n:number,unit:string):{location:string;quantity:number}[]=>{
            demand(raw === undefined || Array.isArray(raw), 'Review receiving locations');
            const rows=Array.isArray(raw)?raw:[{location:p.location,quantity:n}];
            demand(rows.length<=50&&new Set(rows.map(r=>r.location)).size===rows.length,'Choose each receiving location once');
            let total=0;
            const result=rows.map(r=>{location(r.location);demand(context.locationEntities?.[r.location]===job!.entity,'Receive into a location in this store');const q=quantity(r.quantity,unit,true);total+=q;return {location:r.location,quantity:q};}).filter(r=>r.quantity>0);
            demand(Math.round(total*1000)===Math.round(n*1000),'Location quantities must equal the received quantity');
            return result;
          };
          if(closed){
            demand(p.materials.length===job.inputs.length,'Account for every original source line');
            for(const source of job.inputs){
              const lines=p.materials.filter((line:any)=>line.inputId===source.id);
              demand(lines.length===1,'Account for every original source exactly once');
              const line=lines[0],back=quantity(line.unused,source.unit,true),used=quantity(line.used,source.unit,true);
              demand(Number(line.scrap||0)===0&&Math.round((back+used)*1000)===Math.round(materialRemaining(source)*1000),'Given minus Came back must equal Consumed in the original unit');
            }
            demand(!p.outputs.length||p.materials.some((line:any)=>Number(line.used)>0),'Unchanged Receive all cannot also create transformed output');
          }
          demand(job.outputs.length+p.outputs.length<=100,'Use at most 100 received item lines per Job Issue');
          const receiptId=uuid(),seen=new Set<string>(job.outputs.map(output=>output.id)),received:Record<string,unknown>[]=[];
          demand(incremental||p.finalReceipt === true, 'Refresh the app to record the final Job Receive');
          demand(job.status === 'active' && (incremental||!job.receiptId), 'This job already has its final receipt');
          demand(p.materials.length === job.inputs.length, 'Review every original material line');
          let physical=0;
          for(const line of p.materials){
            demand(!seen.has(line.inputId),'Duplicate material line');seen.add(line.inputId);
            const material=job.inputs.find(input=>input.id===line.inputId);demand(material,'Material identity changed');
            const unused = quantity(line.unused ?? 0, material.unit, true);
            const remaining = materialRemaining(material);
            demand(unused <= remaining, 'Returned quantity exceeds material still with karigar');
            const used = incremental?quantity(line.used??0,material.unit,true):Math.round((remaining - unused) * 1000) / 1000;
            const lost = incremental ? quantity(line.lost ?? 0, material.unit, true) : 0;
            demand(Math.round((used+unused+lost)*1000)<=Math.round(remaining*1000),'Used, came back and lost are more than what is still with the karigar');
            demand(!incremental||Number(line.scrap||0)===0,'Record only verified used and returned material; no silent write-off');
            const returnedAllocations=incremental?allocation(line.allocations,unused,material.unit):[{location:p.location,quantity:unused}];
            if (!(unused + used + lost)) continue;
            const source=get(material.stockId);demand(source.status==='in_production'&&source.metadata.productionJob===job.id,'Material custody changed');
            for(const a of returnedAllocations)if(a.quantity){move(source,a.quantity,a.location,incremental&&(source.metadata.ownership==='customer'||source.metadata.reservation)?'reserved':'in_stock',{...source.metadata,productionJob:null,inputId:null,returnedFromJob:job.id},'job_receive');received.push({inputId:material.id,name:material.name,quantity:a.quantity,unit:material.unit,location:a.location,kind:'unchanged'});}
            if(used)move(source,used,source.location_id,'archived',{...source.metadata,condition:'consumed'},'adjustment');
            material.unused = Math.round((material.unused + unused) * 1000) / 1000;
            material.used = Math.round((material.used + used) * 1000) / 1000;
            if (used) received.push({inputId:material.id,name:material.name,quantity:used,unit:material.unit,kind:'consumed'});
            physical += unused + used;
            if (lost) {
              const record = writeOff(material, lost, line.lossReason, line.lossNote);
              received.push({ inputId: material.id, name: material.name, quantity: lost, unit: material.unit, kind: 'lost', reason: record.reason, ...(record.note ? { note: record.note } : {}), by: record.by, ...(record.byName ? { byName: record.byName } : {}) });
              physical += lost;
            }
          }
          effect.products=[];
          const ownerships=new Set(job.inputs.map(input=>String(get(input.stockId).metadata.ownership||'business')));
          demand(ownerships.size<=1,'Receive customer-owned and business-owned work separately');
          const owned=job.inputs.length?get(job.inputs[0].stockId).metadata:{};
          for(const line of p.outputs){
            demand(typeof line.id==='string'&&/^[0-9a-f-]{36}$/i.test(line.id)&&!seen.has(line.id),'Invalid received item identity');seen.add(line.id);
            const sourceGroups:string[]=Array.isArray(line.orderGroupIds)?line.orderGroupIds:[line.orderGroupId];
            demand(sourceGroups.length>0&&sourceGroups.length<=20&&new Set(sourceGroups).size===sourceGroups.length&&sourceGroups.every(id=>job!.orderGroups?.some(group=>group.id===id)),'Choose valid original Production Orders once each');
            const shared=sourceGroups.length>1;
            demand(!shared||line.allocationStatus==='unresolved','Shared output attribution must remain unresolved until reviewed');
            line.orderGroupId=sourceGroups[0];
            const name=String(line.name||'').trim(),unit=String(line.unit||'');
            demand(name.length>0&&name.length<=500&&unit.length>0&&unit.length<=20&&['wip','finished'].includes(line.stage),'Review received item details');
            demand(incremental||['pcs','m','mtr','set','sets','kg'].includes(unit),'Review received item unit');
            const n=quantity(line.quantity,unit);demand(n<=1000000,'Received quantity is too large');
            demand(!(closed||incremental)||line.stage!=='finished'||Boolean(line.productId),'Choose the exact Item Master variant for finished output');
            const linked=line.productId?product(String(line.productId)):null;
            demand(!(closed||incremental)||!linked||Boolean(linked.business_product_code?.trim()),'Set the permanent business code on the selected Item Master before receiving finished output');
            const receivedVariant=incremental&&linked?productionOutputVariant(linked,{colour:line.colour,size:line.size}):null;
            if(incremental){
              demand(typeof line.orderItemId==='string','Choose the original planned item for this output');
              const group=job.orderGroups!.find(g=>g.id===line.orderGroupId)!,planned=group.snapshot.items.find(i=>i.id===line.orderItemId);
              demand(planned&&planned.unit===unit,'The output unit must match its original planned item');
              const already=job.outputs.filter(o=>o.orderGroupId===line.orderGroupId&&o.orderItemId===line.orderItemId).reduce((s,o)=>s+o.returned,0);
              demand(Math.round((already+n)*1000)<=Math.round(planned.quantity*1000),'Finished output exceeds the outstanding planned quantity');
              demand(!shared,'Allocate each finished item to its exact planned source; do not duplicate a shared output');
              demand(job.inputs.some(input => input.orderGroupId === line.orderGroupId && input.orderItemId === line.orderItemId && input.used > 0), 'Allocate used source material to this planned item before creating output');
            }
            const productId=linked?.id||uuid(),code=linked?.business_product_code||`${line.stage==='wip'?'WIP':'FG'}/${productId.replaceAll('-','').slice(0,16).toUpperCase()}`;
            demand(!line.outputStatus||['available','held'].includes(line.outputStatus),'Choose output availability');
            const held=line.outputStatus==='held';
            if(!linked)effect.products.push({id:productId,title:name,code,stage:line.stage,unit,...(line.photo?{photo:String(line.photo)}:{})});
            const output:Output={id:line.id,productId,name,code,unit,quantity:n,returned:n,accepted:held?0:n,lost:0,orderGroupId:line.orderGroupId,...(line.orderItemId?{orderItemId:line.orderItemId}:{}),...(shared?{orderGroupIds:sourceGroups,allocationStatus:'unresolved' as const}:{})};job.outputs.push(output);
            // Saleable pieces receive permanent identity once, independently of printing.
            const serial=(closed||incremental)&&line.stage==='finished'&&['pcs','pc','piece','pieces','set','sets'].includes(unit.toLowerCase());
            const destinations=incremental?allocation(line.allocations,n,unit):[{location:p.location,quantity:n}];
            demand(!serial||n<=5000&&working.filter(s=>!context.stocks.some(before=>before.id===s.id)).length+n<=5000,'This receipt exceeds the 5,000-piece processing limit');
            const sourceGroup=job.orderGroups!.find(g=>g.id===line.orderGroupId)!;
            const plannedItem=sourceGroup.snapshot.items.find(i=>i.id===line.orderItemId);
            const outputSources=incremental?job.inputs.filter(input=>input.orderGroupId===line.orderGroupId&&input.orderItemId===line.orderItemId):job.inputs;
            const sourceOwnership=outputSources.map(input=>get(input.stockId).metadata);
            demand(!incremental||new Set(sourceOwnership.map(meta=>`${meta.ownership||'business'}:${meta.salesVisit||''}:${meta.salesLine||''}`)).size<=1,'Receive each customer-owned source separately');
            const outputOwner=incremental?(sourceOwnership[0]||{}):owned;
            for(const destination of destinations)for(let piece=0;piece<(serial?destination.quantity:1);piece++){
              const identity=serial?context.outputIdentity?.(output.id,destination.location,piece):undefined;
              const stockId=identity?.id||uuid(),stock:Stock={id:stockId,product_id:productId,company_entity_id:job.entity,location_id:destination.location,quantity:serial?1:destination.quantity,status:held?'damaged':outputOwner.ownership==='customer'||Boolean(incremental&&plannedItem?.instructions.sourceLineId)?'reserved':'in_stock',sku:code,...(serial?{barcode:identity?.barcode||`UF-${stockId.replaceAll('-','').toUpperCase()}`}:{}) ,metadata:{unit,productionJob:job.id,receiptId,outputId:output.id,inventoryStage:line.stage,ownership:outputOwner.ownership||'business',...(incremental?{productionOrder:sourceGroup.orderId,productionOrderItem:line.orderItemId,sourceRevision:sourceGroup.orderRevision,...(plannedItem?.instructions.sourceLineId?{salesOrderLine:plannedItem.instructions.sourceLineId,salesOrder:plannedItem.instructions.sourceSnapshot?.sourceOrderId||sourceGroup.snapshot.sourceOrderId,allocationStatus:'customer_allocated'}:{})}:{}),...(held?{condition:'quality_hold'}:{}),...(serial?{physicalIdentityVersion:1,pieceRevision:0,...(incremental?{...(receivedVariant?.colour?{pieceColour:receivedVariant.colour}:{}),...(receivedVariant?.size?{pieceSize:receivedVariant.size}:{})}:{pieceColour:line.colour||''})}:{}),...(outputOwner.ownership==='customer'?{salesVisit:outputOwner.salesVisit,salesLine:outputOwner.salesLine}:{}),...(line.photo?{thumbnail_url:String(line.photo)}:{})}};
              if(shared){stock.metadata.sourceProductionOrders=sourceGroups.map(groupId=>{const group=job!.orderGroups!.find(group=>group.id===groupId)!;return {groupId,orderId:group.orderId,revision:group.orderRevision};});stock.metadata.allocationStatus='unresolved';}
              working.push(stock);save(stock);
            }
            for(const destination of destinations)effect.movements.push({id:uuid(),product_id:productId,to_location_id:destination.location,to_entity_id:job.entity,movement_type:'job_receive',quantity:destination.quantity,reason:'Received transformed work',related_entity_type:'production_job',related_entity_id:job.id,authorized_by:context.actor,created_by:context.actor});received.push({...line,productId,code,unit,kind:'transformed',allocations:destinations});physical+=n;
          }
          demand(physical > 0, 'There is no remaining material or received output to record');
          demand(!incremental||!p.outputs.length||job.inputs.some(l=>l.used>0),'New output requires explicit used source material');
          if(!incremental)job.receiptId = receiptId;
          if (incremental && p.quote !== undefined) {
            demand(job.paid === 0 && (charges(current!) || 0) === 0, "This job's rate is already approved");
            job.quote = quoted(p.quote);
          }
          effect.receipt={id:receiptId,job_id:job.id,received_by:context.actor,received_date:now.slice(0,10),quantity_received:null,quantity_rejected:null,workspace_lines:received,quality_status:'accepted',notes:p.note||null};
          effect.event.payload.received=received;
        } else if (c.action === "receive") {
          location(p.location);
          if (job.receiptMode === "single") {
            demand(!job.receiptId && job.outputs.every((o) => o.returned === 0), "This job already has its single receipt");
            demand(Array.isArray(p.lines) && p.lines.length === job.outputs.length && job.outputs.every((o) => p.lines.some((l: any) => l.outputId === o.id && Number(l.quantity) === o.quantity)), "Receive all outputs together; correct the expected output before recording this receipt");
          }
          demand(
            Array.isArray(p.lines) && p.lines.length,
            "Enter what arrived",
          );
          const seen = new Set<string>();
          let total = 0,
            held = 0;
          const receiptId = uuid();
          for (const l of p.lines) {
            demand(!seen.has(l.outputId), "Duplicate output line");
            seen.add(l.outputId);
            const o = job.outputs.find((v) => v.id === l.outputId);
            demand(o, "Output changed");
            const n = quantity(l.quantity, o.unit, true),
              h = quantity(l.held || 0, o.unit, true);
            demand(h <= n, "Held cannot exceed back today");
            if (!n) continue;
            demand(
              n <= o.quantity - o.returned,
              "Receipt exceeds outstanding quantity; refresh this job",
            );
            if (h)
              demand(String(l.reason || "").trim(), "Choose a hold reason");
            const accepted = n - h;
            let source: Stock;
            if (job.mode === "same") {
              const m = job.inputs.find((v) => v.id === o.id)!;
              source = get(m.stockId);
              demand(
                source.status === "in_production" &&
                  source.metadata.productionJob === job.id,
                "Custody changed",
              );
            } else {
              source = {
                id: uuid(),
                product_id: o.productId,
                company_entity_id: job.entity,
                location_id: p.location,
                quantity: n,
                status: "in_production",
                sku: o.code || o.productId,
                metadata: { unit: o.unit },
              };
              working.push(source);
              changes.set(source.id, {
                before: null,
                after: structuredClone(source),
              });
            }
            const metadata = {
              ...source.metadata,
              productionJob: job.id,
              outputId: o.id,
              receiptId,
              unit: o.unit,
              worker: null,
              inputId: null,
            };
            if (accepted)
              move(
                source,
                accepted,
                p.location,
                "in_stock",
                { ...metadata, condition: job.receiptMode === "single" ? "awaiting_details" : null },
                "job_receive",
              );
            if (h)
              move(
                source,
                h,
                p.location,
                "damaged",
                { ...metadata, condition: "held", reason: l.reason },
                "job_receive",
              );
            o.returned = Math.round((o.returned + n) * 1000) / 1000;
            o.accepted = Math.round((o.accepted + accepted) * 1000) / 1000;
            total += n;
            held += h;
          }
          demand(total > 0, "Enter at least one arrival");
          const compatible =
            new Set(
              job.outputs
                .filter((o) =>
                  p.lines.some(
                    (l: any) => l.outputId === o.id && Number(l.quantity) > 0,
                  ),
                )
                .map((o) => o.unit),
            ).size === 1;
          effect.receipt = {
            id: receiptId,
            job_id: job.id,
            received_by: context.actor,
            received_date: now.slice(0, 10),
            quantity_received: compatible ? total : null,
            quantity_rejected: compatible ? held : null,
            workspace_lines: p.lines.map((l: any) => ({
              ...l,
              unit: job!.outputs.find((o) => o.id === l.outputId)?.unit,
            })),
            quality_status: held ? "needs_review" : "accepted",
            notes: p.note || null,
          };
          if (job.receiptMode === "single") {
            job.receiptId = receiptId;
            if (job.mode === "different") {
              demand(Array.isArray(p.materials) && p.materials.length === job.inputs.length, "Account for every issued material in this receipt");
              const materialIds = new Set<string>();
              const discrepancies: unknown[] = [];
              for (const l of p.materials) {
                demand(!materialIds.has(l.inputId), "Duplicate material line");
                materialIds.add(l.inputId);
                const m = job.inputs.find((input) => input.id === l.inputId);
                demand(m, "Material identity changed");
                const used = quantity(l.used, m.unit, true), unused = quantity(l.unused, m.unit, true), short = quantity(l.short || 0, m.unit, true);
                demand(Math.round((used + unused + short) * 1000) === Math.round(m.quantity * 1000), "Used, returned and short must equal the quantity sent");
                const s = get(m.stockId);
                demand(s.metadata.productionJob === job.id && s.status === "in_production", "Material custody changed");
                if (unused) move(s, unused, p.location, "in_stock", { ...s.metadata, productionJob: null, inputId: null, returnedFromJob: job.id }, "job_receive");
                if (used) move(s, used, s.location_id, "archived", { ...s.metadata, condition: "consumed" }, "adjustment");
                if (short) {
                  demand(String(l.reason || "").trim().length >= 3, "Explain each material shortage");
                  s.metadata = { ...s.metadata, condition: "discrepancy", shortageReason: String(l.reason), receiptId };
                  save(s); // Retain custody: this is not a stock write-off.
                  discrepancies.push({ inputId: m.id, stockId: s.id, quantity: short, unit: m.unit, reason: l.reason });
                }
                Object.assign(m, { used, unused, short });
              }
              if (discrepancies.length) effect.review = {
                id: uuid(), product_id: job.inputs[0].productId, company_entity_id: job.entity,
                production_job_id: job.id, issue_type: "material_loss_review", severity: "high",
                description: JSON.stringify({ receiptId, discrepancies }), detected_by: context.actor, resolution_status: "under_review",
              };
              effect.event.payload.materials = structuredClone(p.materials);
            }
          }
        } else if (c.action === "finalize") {
          demand(manager, "A manager must finalize received costs");
          demand(job.receiptMode === "single" && job.receiptId && !job.finalizedAt, "Choose a received job awaiting finalization");
          demand(isComplete(job, working), "Resolve held outputs before finalizing");
          const jobWork = amount(Number(p.jobWork));
          demand(Number.isFinite(Number(p.jobWork)) && Number(p.jobWork) >= 0, "Enter the agreed total job-work charge");
          demand(job.paid === 0 && (charges(job) || 0) === 0, "Already recognized charges require an authorized adjustment");
          let materials = 0;
          for (const m of job.inputs) {
            const s = get(m.stockId);
            demand(s.cost_price !== null && s.cost_price !== undefined && Number.isFinite(Number(s.cost_price)) && Number(s.cost_price) >= 0, "Set the input material cost before finalizing");
            materials += Number(s.cost_price) * (job.mode === "same" ? m.quantity : m.used);
          }
          materials = amount(materials);
          const totalCost = amount(materials + jobWork);
          const outputs = working.filter((s) => s.metadata.receiptId === job!.receiptId && s.quantity > 0 && s.metadata.condition === "awaiting_details");
          demand(outputs.length > 0, "Received output stock is missing");
          const units = new Set(outputs.map((s) => s.metadata.unit));
          const totalQuantity = outputs.reduce((n, s) => n + s.quantity, 0);
          demand(units.size === 1 || Array.isArray(p.allocations), "Outputs with different units need explicit total cost allocations");
          if (Array.isArray(p.allocations)) {
            const ids = p.allocations.map((v: any) => v?.stockId);
            demand(ids.length === outputs.length && new Set(ids).size === ids.length &&
              ids.every((id: string) => outputs.some((s) => s.id === id)),
              "Provide exactly one allocation for each received output");
          }
          let allocated = 0;
          for (let i = 0; i < outputs.length; i++) {
            const s = outputs[i];
            const manual = Array.isArray(p.allocations) ? p.allocations.find((v: any) => v.stockId === s.id) : null;
            if (Array.isArray(p.allocations)) demand(manual && Number.isFinite(Number(manual.total)) && Number(manual.total) >= 0, "Enter a cost allocation for every output");
            const cost = manual ? amount(Number(manual.total)) : i === outputs.length - 1 ? amount(totalCost - allocated) : amount(totalCost * s.quantity / totalQuantity);
            allocated = amount(allocated + cost);
            s.cost_price = cost / s.quantity;
            s.metadata = { ...s.metadata, condition: null, finalizedAt: now, materialCostTotal: materials, jobWorkCostTotal: jobWork, allocatedCostTotal: cost };
            save(s); // Same stock identity; no new receipt or movement.
          }
          demand(allocated === totalCost, "Output allocations must equal material cost plus job-work charge");
          job.rate = { ...job.rate, status: "agreed", rate: jobWork, basis: "fixed", version: job.rate.version + 1 };
          job.costSummary = { materials, jobWork, total: totalCost };
          job.finalizedAt = now;
        } else if (
          ["accept", "rework", "rework_return", "loss"].includes(c.action)
        ) {
          const s = get(p.stockId);
          demand(
            s.metadata.productionJob === job.id,
            "Held identity does not belong to this job",
          );
          const o = job.outputs.find((v) => v.id === s.metadata.outputId);
          demand(o, "Original output identity missing");
          const n = quantity(p.quantity, o.unit);
          demand(n <= s.quantity, "Held quantity changed");
          if (c.action === "rework_return") {
            demand(
              s.status === "in_production" && s.metadata.rework,
              "This rework is not outstanding",
            );
            location(p.location);
            const h = quantity(p.held || 0, o.unit, true);
            demand(h <= n, "Held cannot exceed returned rework");
            if (h) demand(p.reason, "Choose a hold reason");
            effect.receipt = {
              id: uuid(),
              job_id: job.id,
              received_by: context.actor,
              received_date: now.slice(0, 10),
              quantity_received: n,
              quantity_rejected: h,
              quality_status: h ? "needs_review" : "accepted",
              notes:
                "Rework return: original output identity retained; not additional production output.",
              workspace_lines: [
                {
                  kind: "rework",
                  outputId: o.id,
                  quantity: n,
                  held: h,
                  unit: o.unit,
                  reason: p.reason || "",
                  dispatchId: s.metadata.rework,
                  originReceiptId: s.metadata.receiptId,
                },
              ],
            };
            if (n - h)
              move(
                s,
                n - h,
                p.location,
                "in_stock",
                { ...s.metadata, condition: job.receiptMode === "single" ? "awaiting_details" : null, rework: null, worker: null },
                "job_receive",
              );
            if (h)
              move(
                s,
                h,
                p.location,
                "damaged",
                { ...s.metadata, rework: null, worker: null, reason: p.reason },
                "job_receive",
              );
            o.accepted = Math.round((o.accepted + n - h) * 1000) / 1000;
          } else {
            demand(
              s.metadata.condition === "held" && s.status === "damaged",
              "This held cohort was already resolved",
            );
            if (c.action === "accept") {
              move(
                s,
                n,
                s.location_id,
                "in_stock",
                { ...s.metadata, condition: job.receiptMode === "single" ? "awaiting_details" : null },
                "adjustment",
              );
              o.accepted = Math.round((o.accepted + n) * 1000) / 1000;
            }
            if (c.action === "rework") {
              demand(
                context.workers.includes(p.worker),
                "Confirm the rework recipient",
              );
              demand(
                String(p.instructions || "").trim(),
                "Enter rework instructions",
              );
              effect.issue = {
                id: uuid(),
                job_id: job.id,
                slip_number: `${job.reference}/RW/${c.operationId.slice(0, 8)}`,
                issued_to_party_id: p.worker,
                product_id: s.product_id,
                quantity: n,
                workspace_lines: [
                  {
                    kind: "rework",
                    id: c.operationId,
                    stockId: s.id,
                    productId: s.product_id,
                    name: o.name,
                    code: o.code,
                    quantity: n,
                    unit: o.unit,
                    originReceiptId: s.metadata.receiptId,
                  },
                ],
                instructions: p.instructions,
                expected_return_date: p.due || null,
                issued_by: context.actor,
                issue_date: now.slice(0, 10),
              };
              move(
                s,
                n,
                s.location_id,
                "in_production",
                {
                  ...s.metadata,
                  rework: c.operationId,
                  worker: p.worker,
                  reworkInstructions: p.instructions,
                  reworkDue: p.due || null,
                },
                "job_issue",
              );
            }
            if (c.action === "loss") {
              demand(manager, "A manager must review this loss");
              demand(
                p.approval && String(p.reason || "").trim(),
                "Record approval reference and actual loss reason",
              );
              demand(
                p.physicallyLost === true,
                "Recoverable damaged goods are not physical loss",
              );
              // No established loss valuation/approval policy exists in the current
              // application. Persist a real review, never imply a completed write-off.
              effect.review = {
                id: uuid(),
                product_id: s.product_id,
                production_job_id: job.id,
                issue_type: "physical_loss_review",
                severity: "high",
                description: JSON.stringify({
                  stockId: s.id,
                  quantity: n,
                  unit: o.unit,
                  location: s.location_id,
                  reason: p.reason,
                  reference: p.approval,
                }),
                detected_by: context.actor,
                resolution_status: "under_review",
              };
              save(s);
              effect.event.payload.outcome = "review_required_no_stock_write";
            }
          }
        } else if (c.action === "material_loss_review") {
          demand(manager, "A manager must review material loss");
          const m = job.inputs.find((m) => m.id === p.inputId);
          demand(m, "Choose the exact material");
          const s = get(m.stockId),
            n = quantity(p.quantity, m.unit);
          demand(
            n <= materialRemaining(m) && n <= s.quantity,
            "Loss report exceeds unresolved custody",
          );
          demand(
            p.physicallyLost === true && String(p.reason || "").trim(),
            "Describe an actual physical loss; recoverable scrap is not loss",
          );
          effect.review = {
            id: uuid(),
            product_id: m.productId,
            production_job_id: job.id,
            issue_type: "material_loss_review",
            severity: "high",
            description: JSON.stringify({
              inputId: m.id,
              stockId: s.id,
              quantity: n,
              unit: m.unit,
              location: s.location_id,
              reason: p.reason,
            }),
            detected_by: context.actor,
            resolution_status: "under_review",
          };
          save(s);
          effect.event.payload.outcome = "review_required_no_stock_write";
        } else if (c.action === "write_off_material") {
          demand(job.status === "active", "This job is already complete");
          demand(job.receiptWorkflowVersion === 2, "Record this loss from the older job's own receipt");
          const m = job.inputs.find((m) => m.id === p.inputId);
          demand(m, "Choose the material that was lost or spoiled");
          effect.event.payload.writeOff = writeOff(m, quantity(p.quantity, m.unit), p.reason, p.note);
        } else if (c.action === "quote_rate") {
          demand(job.paid === 0 && (charges(job) || 0) === 0, "This job's rate is already approved");
          job.quote = quoted(p);
        } else if (c.action === "reconcile") {
          demand(
            job.mode === "different",
            "Only different-output jobs reconcile materials",
          );
          location(p.location);
          demand(Array.isArray(p.lines), "Enter cumulative material totals");
          const seen = new Set<string>();
          for (const l of p.lines) {
            demand(!seen.has(l.inputId), "Duplicate material line");
            seen.add(l.inputId);
            const m = job.inputs.find((v) => v.id === l.inputId);
            demand(m, "Material identity changed");
            const used = quantity(l.used, m.unit, true),
              unused = quantity(l.unused, m.unit, true),
              scrap = quantity(l.scrap, m.unit, true);
            demand(
              used >= m.used && unused >= m.unused && scrap >= m.scrap,
              "Lowering recorded totals requires an authorised correction",
            );
            demand(
              Math.round((used + unused + scrap + m.loss) * 1000) / 1000 <=
                m.quantity,
              "Material totals exceed issued quantity",
            );
            const s = get(m.stockId);
            demand(
              s.metadata.productionJob === job.id &&
                (s.status === "in_production" ||
                  (s.status === "archived" &&
                    s.quantity === 0 &&
                    materialRemaining(m) === 0)),
              "Material custody changed",
            );
            if (unused > m.unused)
              move(
                s,
                unused - m.unused,
                p.location,
                "in_stock",
                {
                  ...s.metadata,
                  productionJob: null,
                  inputId: null,
                  returnedFromJob: job.id,
                },
                "job_receive",
              );
            if (scrap > m.scrap) {
              demand(p.scrapLocation, "Choose where recoverable scrap is kept");
              location(p.scrapLocation);
              move(
                s,
                scrap - m.scrap,
                p.scrapLocation,
                "damaged",
                { ...s.metadata, condition: "scrap" },
                "adjustment",
              );
            }
            if (used > m.used)
              move(
                s,
                used - m.used,
                s.location_id,
                "archived",
                { ...s.metadata, condition: "consumed" },
                "adjustment",
              );
            Object.assign(m, { used, unused, scrap });
          }
        } else if (c.action === "rate") {
          demand(manager, "A manager must agree or revise the rate");
          demand(
            job.paid === 0 && (charges(job) || 0) === 0,
            "Recognised or paid charges require a separate authorised adjustment, not repricing",
          );
          job.rate = { ...p.rate, version: job.rate.version + 1, approved: 0 };
          delete job.quote;
        } else if (c.action === "approve_charges") {
          demand(manager, "A manager must approve charges");
          const recognised = charges(job);
          const approved = Number(p.amount);
          demand(
            recognised !== null &&
              Number.isFinite(approved) &&
              approved >= job.rate.approved &&
              approved <= recognised,
            "Approval must be within recognised charges and cannot reverse earlier approvals",
          );
          demand(
            String(p.reference || "").trim(),
            "Enter the approval reference",
          );
          job.rate.approved = amount(approved);
        } else if (c.action === "allocate_worker_advance") {
          demand(["owner", "admin"].includes(context.role), "Only authorised payment operators can apply worker advances");
          const balance = payable(job);
          const allocation = Number(p.amount);
          demand(!p.worker || p.worker === job.worker, "Advance belongs to a different worker");
          demand(balance !== null && validWorkerAmount(p.amount) && allocation <= balance,
            "Advance must be within this job’s approved balance");
          demand(typeof p.advanceId === "string" && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(p.advanceId),
            "Choose a recorded advance");
          job.advanceApplied = amount((job.advanceApplied ?? 0) + allocation);
          effect.event.payload = { advanceId: p.advanceId, amount: allocation };
        } else if (c.action === "payment") {
          demand(
            ["owner", "admin"].includes(context.role),
            "Only authorised payment operators can record worker payments",
          );
          const balance = payable(job);
          demand(
            balance !== null &&
              validWorkerAmount(p.amount) &&
              Number(p.amount) <= balance,
            "Payment exceeds this job’s approved balance",
          );
          demand(
            ["Cash", "UPI", "Bank transfer", "Cheque"].includes(p.method) &&
              /^\d{4}-\d{2}-\d{2}$/.test(p.date),
            "Choose payment method and date",
          );
          effect.event.payload = { amount: Number(p.amount), method: p.method, date: p.date, reference: String(p.reference || "") };
          job.paid = amount(job.paid + Number(p.amount));
          effect.payment = {
            id: uuid(),
            company_entity_id: job.entity,
            transaction_type: "payment",
            related_entity_type: "production_job",
            related_entity_id: job.id,
            transaction_date: p.date,
            amount: amount(Number(p.amount)),
            export_status: "not_exported",
            gst_fields: {
              method: p.method,
              reference: p.reference || "",
              verification: "staff_recorded",
              operation_id: c.operationId,
            },
          };
        } else if (c.action === "revise") {
          demand(
            p.instructions !== undefined ||
              p.due !== undefined ||
              p.references !== undefined,
            "Choose a detail to revise",
          );
          if (p.instructions !== undefined)
            job.instructions = String(p.instructions);
          if (p.due !== undefined) job.due = String(p.due);
          if (p.references !== undefined) job.references = p.references;
        } else throw Error("Unsupported production action");
        if (c.action !== "allocate_worker_advance" && c.action !== "payment") {
          const complete = isComplete(job, working);
          job.status = complete ? "completed" : "active";
          job.completedAt = complete ? job.completedAt || now : null;
        }
      }
    }
    demand(job, "Missing job");
    demand(
      context.locations.includes(job.source) ||
        (job.status === "draft" && !job.source),
      "Source is not authorised",
    );
    demand(["same", "different"].includes(job.mode), "Invalid output mode");
    demand(
      ["agreed", "to_agree"].includes(job.rate.status) &&
        ["accepted", "fixed"].includes(job.rate.basis) &&
        ["acceptance", "completion", "approval"].includes(job.rate.due),
      "Invalid rate agreement",
    );
    if (job.rate.status === "agreed") {
      demand(
        manager ||
          (current?.rate.status === "agreed" &&
            JSON.stringify(current.rate) === JSON.stringify(job.rate)),
        "A manager must approve a new agreement",
      );
      demand(
        job.rate.rate !== null &&
          Number.isFinite(job.rate.rate) &&
          job.rate.rate >= 0,
        "Enter the agreed rate",
      );
      if (job.rate.basis === "accepted")
        demand(
          new Set(job.outputs.map((o) => o.unit)).size <= 1,
          "Per-unit rates cannot combine different units",
        );
    } else job.rate.rate = null;
    job.revision = c.revision + 1;
    effect.job = job;
  }
  effect.event.payload.agreementBefore = current?.rate || null;
  effect.event.payload.recognisedBefore = current ? charges(current) : null;
  effect.event.payload.recognisedAfter = effect.job
    ? charges(effect.job)
    : null;
  if (c.action === "revise")
    effect.event.payload.previous = {
      instructions: current?.instructions,
      due: current?.due,
      references: current?.references,
    };
  if (c.action === "move")
    effect.event.payload.lines = p.lines.map((l: any) => {
      const s = context.stocks.find((s) => s.id === l.stockId)!;
      return {
        ...l,
        name: product(s.product_id).title,
        unit: s.metadata.unit || "pcs",
        condition: s.metadata.condition || s.status,
        productId: s.product_id,
        metadata: s.metadata,
      };
    });
  effect.stocks = Array.from(changes.values());
  return effect;
}
