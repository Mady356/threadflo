import { branchTimezone } from "@/lib/threadflo/business-calendar";
import { randomUUID } from "node:crypto";
import { intelligenceDB } from "./intelligence-database";
import { scope, checked } from "./intelligence-workspace";
import type { OperationalActor } from "./operational/authz";
import { AuthError } from "./auth";
import {
  REPORTS,
  REPORT_RULES,
  reportDefinition,
  resolvePeriod,
  resolveCategory,
  dateAdd,
  aggregate,
  cents,
  jobRemaining,
  jobOverdue,
  type Definition,
  type SourceRow,
  type ReportResult,
} from "@/lib/intelligence/reports";
import { isAvailable } from "@/lib/intelligence/product-stock/profile";
import { reportFindings } from "@/lib/intelligence/findings";

/** Raised when an owner's wording maps to more than one (or no) recorded value. */
export class ClarificationNeeded extends AuthError {
  constructor(
    message: string,
    public options: string[],
    public field: "category",
  ) {
    super(message, 422);
  }
}
export async function allRows(make: () => any): Promise<any[]> {
  const rows: any[] = [];
  for (let offset = 0; offset < 100000; offset += 1000) {
    const batch = (checked as (r: unknown) => any[])(await make().range(offset, offset + 999));
    rows.push(...batch);
    if (batch.length < 1000) return rows;
  }
  throw new AuthError(
    "This report exceeds the safe query limit. Narrow its scope; no incomplete total was returned.",
    422,
  );
}
/** Domains whose records contribute to a report family. Every one must be authorised. */
export function reportDomains(definition: Pick<Definition, "kind" | "side">) {
  const family = REPORTS.find((r) => r.kind === definition.kind)!;
  const domains: string[] = [family.domain];
  if (definition.kind === "unsold" || definition.kind === "slow") domains.push("sales");
  if (definition.kind === "payments" && definition.side === "customers") domains.push("sales");
  return domains;
}
async function inChunks<T>(ids: string[], read: (chunk: string[]) => Promise<T[]>) {
  const out: T[] = [];
  for (let i = 0; i < ids.length; i += 500) out.push(...(await read(ids.slice(i, i + 500))));
  return out;
}
/**
 * One calculation used by Ask, Reports, insights and exports. Rechecks scope,
 * reads one SQL snapshot per family and returns all contributing rows.
 * Persisting the snapshot is the caller's decision (see executeReport).
 */
export async function calculateReport(
  actor: OperationalActor,
  entity: string,
  input: unknown,
  now = new Date(),
  productFilter?: string,
): Promise<Omit<ReportResult, "id">> {
  const definition = reportDefinition(input),
    family = REPORTS.find((r) => r.kind === definition.kind)!;
  for (const domain of reportDomains(definition)) await scope(actor, entity, domain);
  const db = intelligenceDB(),
    branch = (checked as (r: unknown) => any)(
      await db
        .from("company_entities")
        .select("*")
        .eq("id", entity)
        .eq("business_group_id", actor.businessGroupId)
        .maybeSingle(),
    );
  if (!branch) throw new AuthError("This branch or record type is not available for your role.", 403);
  const timezone = branchTimezone(branch),
    asOf = now.toISOString(),
    bounds = resolvePeriod(definition, new Date(asOf), timezone),
    warnings: string[] = [],
    filters: string[] = [];
  if(input&&typeof input==='object'&&!('version' in input)&&(input as {from?:unknown}).from!==undefined)warnings.push('Legacy definition executed with recorded-v2 counting rules. Historical answers are unchanged; review How we counted before updating the saved definition.');
  if (!branch.reporting_timezone)
    warnings.push(
      "Business reporting timezone is not configured. Date bounds use India time (Asia/Kolkata).",
    );
  if (definition.location) {
    const location = checked(
      await db
        .from("inventory_locations")
        .select("id,name")
        .eq("id", definition.location)
        .eq("company_entity_id", entity)
        .maybeSingle(),
    );
    if (!location) throw new AuthError("Location is not authorised", 403);
    filters.push(`Location: ${location.name || definition.location}`);
  }
  const { comparison, ...period } = bounds;
  const base = {
    definition,
    title: family.title,
    measure: "Invoice totals incl. tax",
    total: null,
    count: 0,
    groups: [],
    previous: null,
    change: null,
    asOf,
    ...period,
    timezone,
    how: "",
    warnings,
    sources: [],
    sourceCount: 0,
    entityId: entity,
    entityName: String(branch.name || ""),
    currency: "INR",
    partial: false,
    rules: REPORT_RULES,
    comparison: definition.compare ? comparison : undefined,
    filters,
  } as Omit<ReportResult, "id">;
  let rows: SourceRow[] = [],
    previous: SourceRow[] = [];
  async function source(family:string, from = definition.compare?bounds.previousFrom:bounds.from):Promise<Record<string,any[]>>{
    const result=await db.rpc('intelligence_report_source',{p_business:actor.businessId,p_group:actor.businessGroupId,p_entity:entity,p_family:family,p_from:from,p_to:bounds.to});
    if(result.error?.message.includes('report_scope_too_large'))throw new AuthError('This report exceeds the 20,000-source safety limit. Narrow its scope; no partial total was returned.',422);
    return checked(result);
  }
  const periodGroup = (date: string) =>
    definition.group === "day"
      ? date
      : definition.group === "week"
        ? dateAdd(date, -((new Date(date + "T12:00:00Z").getUTCDay() + 6) % 7))
        : "All records";
  /** Categories are matched only exactly or by a unique singular/plural form; otherwise ask. */
  function matchCategory(available: string[]) {
    const match = resolveCategory(definition.category, available);
    if (match.status === "any") return null;
    if (match.status === "ambiguous" || match.status === "none")
      throw new ClarificationNeeded(
        match.status === "ambiguous"
          ? `“${definition.category}” matches more than one recorded category. Which one do you mean?`
          : `No recorded category matches “${definition.category}” in this scope.${match.options.length ? " Choose a recorded category:" : ""}`,
        match.options,
        "category",
      );
    filters.push(
      match.status === "exact"
        ? `Category: ${match.label}`
        : `Category: ${match.label} (matched from “${definition.category}”)`,
    );
    return match.label.toLowerCase();
  }
  if (definition.kind === "sales") {
    const {sales,visits,lines}=await source('sales');
    const breakdown =
      ["category", "type", "product"].includes(definition.group) ||
      !!definition.category;
    const scoped = sales.filter(
      (s) =>
        !definition.location ||
        visits.some(
          (v) =>
            v.id === s.sales_visit_id && v.location_id === definition.location,
        ),
    );
    if (definition.location && sales.some((s) => !s.sales_visit_id))
      warnings.push(
        "Legacy bills without a recorded selling location are excluded from this location filter.",
      );
    const visitIds = new Set(scoped.map((s) => s.sales_visit_id));
    const category = breakdown && definition.category
      ? matchCategory(lines.filter((l) => visitIds.has(l.visit_id)).map((l) => String(l.snapshot?.category || "")))
      : null;
    for (const sale of scoped) {
      const target = sale.sale_date >= bounds.from ? rows : previous,
        common = {
          id: sale.id,
          label: sale.invoice_number || sale.id,
          href: sale.sales_visit_id
            ? `/sales/record-sale?visit=${sale.sales_visit_id}`
            : `/r/${sale.id}`,
          date: sale.sale_date,
        };
      const customer = sale.customer_name || (sale.customer_id ? "Customer on record" : "Walk-in / unnamed");
      if (breakdown) {
        const eligible = lines.filter(
          (l) => l.visit_id === sale.sales_visit_id,
        );
        if (
          !eligible.length ||
          eligible.reduce((n, l) => n + cents(l.total), 0) !== cents(sale.total)
        )
          throw new AuthError(
            "Line-level totals do not reconcile for every bill. Category/type reporting is unavailable for this scope; use invoice totals by day or customer.",
            422,
          );
        for (const l of eligible) {
          if (productFilter && !l.product_id) throw new AuthError("Product coverage is incomplete.",422);
          if (productFilter && l.product_id!==productFilter) continue;
          const snapshot = l.snapshot || {},
            lineCategory = String(snapshot.category || "Unclassified");
          if (category && lineCategory.toLowerCase() !== category) continue;
          // Historical, explicitly reviewed merchandise labels only. Never infer a fibre/type from images or names.
          const labels = Array.isArray(snapshot.reviewedMerchandiseTypes)
            ? snapshot.reviewedMerchandiseTypes
            : [];
          const type =
            labels.length === 1
              ? String(labels[0])
              : labels.length > 1
                ? "Multiple / unallocated types"
                : "Unclassified";
          const group =
            definition.group === "category"
              ? lineCategory
              : definition.group === "type"
                ? type
                : definition.group === "product"
                  ? String(snapshot.name || "Unknown product")
                  : definition.group === "customer"
                    ? customer
                    : periodGroup(sale.sale_date);
          target.push({
            ...common,
            amount: Number(l.total),
            group,
            detail: `${snapshot.name || "Item"} · original settled line allocation`,
          });
        }
      } else
        target.push({
          ...common,
          amount: cents(sale.total) / 100,
          group:
            definition.group === "customer"
              ? customer
              : periodGroup(sale.sale_date),
        });
    }
    base.how =
      "Issued sale_entries (confirmed or returned), sale_date, each invoice counted once. Invoice totals including recorded tax, discounts and charges; gross issued value, not cash or profit. Returned invoices retain their original gross value: returns are not netted. Cancelled/unconfirmed bills excluded. Category/product/type reports use immutable settled Sales line allocations only and require reconciliation to every invoice. Missing Type is Unclassified; overlapping reviewed Types remain one Multiple/unallocated bucket. Unreviewed predictions are never used.";
  } else if (["purchases", "suppliers"].includes(definition.kind)) {
    const {receipts}=await source('purchases');
    for (const r of receipts) {
      const p = r.entry;
      if (
        !p ||
        !["received", "posted"].includes(r.stage) ||
        p.status === "cancelled"
      )
        continue;
      const d = r.document,
        date = String(d.h.date || p.invoice_date || "");
      if (
        date < (definition.compare ? bounds.previousFrom : bounds.from) ||
        date > bounds.to ||
        (definition.location && d.h.godown !== definition.location)
      )
        continue;
      const target = date >= bounds.from ? rows : previous;
      target.push({
        id: p.id,
        label: String(d.h.vchr || p.invoice_number || p.id),
        href: `/r/${p.id}`,
        date,
        amount: cents(p.total) / 100,
        group:
          definition.kind === "suppliers" || definition.group === "supplier"
            ? String(d.h.supplier_name || p.supplier_id || "Unknown supplier")
            : periodGroup(date),
        detail: `${r.stage} · ${d.h.supplier_name || "Supplier on record"}`,
      });
    }
    base.how =
      "Received/posted purchase receipt records matched to purchase_entries, invoice date and recorded invoice total incl. tax. Cancelled records excluded. Gross purchases, not payments or net returns. Drafts not yet received excluded.";
    if (definition.kind === "suppliers")
      warnings.push(
        "On-time and quality rates are unavailable: validated promise dates, inspection outcomes and denominator rules are not established. Recorded purchase value is shown; no supplier score is inferred.",
      );
  } else if (definition.kind === "unsold" || definition.kind === "slow") {
    const [{sales,lines},{rows:stock}]=await Promise.all([source('sales', bounds.from),source('stock')]);
    if(!sales.length)throw new AuthError('Sales coverage cannot be established for this period. No products were labelled unsold.',422);
    const byVisit=new Map<string,typeof lines>();
    for(const line of lines){const group=byVisit.get(line.visit_id)||[];group.push(line);byVisit.set(line.visit_id,group);}
    if(sales.some(s=>{const group=byVisit.get(s.sales_visit_id)||[];return !s.sales_visit_id||!group.length||group.some(l=>!l.product_id)||group.reduce((n,l)=>n+cents(l.total),0)!==cents(s.total);}))throw new AuthError('Product-level sales coverage is incomplete. No products were labelled unsold.',422);
    const visitIds=new Set(sales.map(s=>s.sales_visit_id));
    const periodLines=lines.filter(l=>visitIds.has(l.visit_id));
    const sold=new Set(periodLines.map(l=>l.product_id));
    const available=stock.filter(s=>isAvailable({ status: s.status, quantity: Number(s.quantity), reserved: Boolean(s.metadata?.reservation), held: Boolean(s.metadata?.condition) })&&(!definition.location||s.location_id===definition.location));
    const candidates=definition.kind==='unsold'?available.filter(s=>!sold.has(s.product_id)):available;
    const ids=Array.from(new Set(candidates.map(s=>s.product_id).filter(Boolean)));
    if(ids.length>5000)throw new AuthError('Too many products; narrow the location scope.',422);
    const products=await inChunks(ids,async chunk=>(checked as (r: unknown) => any[])(await db.from('products').select('id,title,category,internal_code,barcode,metadata').eq('business_group_id',actor.businessGroupId).in('id',chunk)));
    const category=definition.category?matchCategory(products.map(p=>String(p.category||''))):null;
    // Units sold per product and unit within the lookback; incompatible units never mix.
    const soldQty=new Map<string,number>();let unknownUnitLines=0,mixedUnits=0;
    for(const l of periodLines){const unit=l.snapshot?.unit;if(!unit){unknownUnitLines++;continue;}const key=`${l.product_id}|${unit}`;soldQty.set(key,(soldQty.get(key)||0)+Number(l.quantity));}
    for(const p of products){
      if(category&&String(p.category||'').toLowerCase()!==category)continue;
      const units=new Map<string,{quantity:number;since:string;sinceSource:'received_date'|'record_created'}>();
      for(const s of candidates.filter(s=>s.product_id===p.id)){
        const unit=s.metadata?.unit||'unit not recorded',since=s.received_date?String(s.received_date).slice(0,10):String(s.created_at).slice(0,10),sinceSource=s.received_date?'received_date' as const:'record_created' as const;
        const prior=units.get(unit);
        units.set(unit,{quantity:(prior?.quantity||0)+Number(s.quantity),since:prior&&prior.since<since?prior.since:since,sinceSource:prior&&prior.since<since?prior.sinceSource:sinceSource});
      }
      for(const [unit,{quantity,since,sinceSource}] of Array.from(units)){
        const ageing=since<=bounds.from?'whole_period' as const:'arrived_during_period' as const;
        const code=p.metadata?.business_product_code||p.internal_code||p.barcode||'Code pending';
        if(definition.kind==='unsold')rows.push({id:p.id,label:p.title,href:`/more/products/${p.id}`,quantity,unit,group:p.category||'Unclassified',since,sinceSource,ageing,detail:`${code} · ${ageing==='whole_period'?`in stock since ${since} or earlier · no recorded sales in this period`:`stock dated ${since} · no recorded sales since then`}`});
        else{
          if(unit==='unit not recorded')continue;
          const productHasUnknownLines=periodLines.some(l=>l.product_id===p.id&&!l.snapshot?.unit);
          if(productHasUnknownLines)continue;
          // Sold in another unit: quantities are not comparable, so the product is excluded.
          if(periodLines.some(l=>l.product_id===p.id&&l.snapshot?.unit&&l.snapshot.unit!==unit)){mixedUnits++;continue;}
          const soldInUnit=Math.round((soldQty.get(`${p.id}|${unit}`)||0)*1000)/1000;
          if(quantity<definition.minStock!||soldInUnit>definition.maxSold!||ageing!=='whole_period')continue;
          rows.push({id:p.id,label:p.title,href:`/more/products/${p.id}`,quantity,unit,sold:soldInUnit,group:p.category||'Unclassified',since,sinceSource,ageing,detail:`${code} · ${quantity} ${unit} available · ${soldInUnit} ${unit} sold ${bounds.from} – ${bounds.to}`});
        }
      }
    }
    base.currency=null;base.total=null;
    if(definition.kind==='unsold'){
      base.measure='Available stock with zero recorded gross sales';
      base.how='Current positive in-stock rows, excluding reservations and condition holds. Zero recorded gross sales in the selected period; returned sales are not treated as never sold. Product-level sales links are required. Units remain separate. Ageing uses the earliest stock row date (received date, otherwise the date the stock record was created); “in stock for the whole period” requires that date on or before the period start. A product that arrived during the period is shown as newer stock, never as aged deadstock. Split or moved stock rows can carry a later date, which only ever understates age. This describes recorded activity, not completeness of offline trading records.';
    }else{
      base.measure=`Available ≥ ${definition.minStock} and sold ≤ ${definition.maxSold}, same unit`;
      base.how=`Slow-mover rule (slow-movers-v1). A product qualifies when, in a single unit, current available stock (in stock, not reserved or held) is at least ${definition.minStock} and recorded gross quantity sold between ${bounds.from} and ${bounds.to} is at most ${definition.maxSold}, and its stock was dated on or before ${bounds.from} (so it had the whole lookback to sell). Sale lines without a recorded unit, stock without a unit and newly arrived stock are excluded rather than mixed. Thresholds are owner-adjustable report settings. This is a review list from recorded history, not a forecast or a buying recommendation.`;
      if(mixedUnits)warnings.push(`${mixedUnits} product${mixedUnits===1?' was':'s were'} sold in a different unit from the stock held, so ${mixedUnits===1?'it is':'they are'} excluded rather than compared.`);
      if(unknownUnitLines)warnings.push(`${unknownUnitLines} sale line${unknownUnitLines===1?'':'s'} in the lookback have no recorded unit; their products are excluded rather than compared across units.`);
    }
  } else if (definition.kind === "stock") {
    const {rows:stock}=await source('stock');
    rows = stock
      .filter(
        (s) =>
          Number(s.quantity) > 0 &&
          ["in_stock", "reserved", "damaged"].includes(s.status) &&
          (!definition.location || s.location_id === definition.location),
      )
      .map((s) => ({
        id: s.id,
        label: s.sku || s.id,
        href: `/more/products/${s.product_id}`,
        quantity: Number(s.quantity),
        unit: s.metadata?.unit || "unit not recorded",
        group: `${s.location_id} · ${s.status} · ${s.metadata?.condition || "no hold recorded"}`,
        detail: s.metadata?.reservation
          ? "Allocated / reserved"
          : "Unallocated",
      }));
    base.measure = "On-hand quantities by unit and custody";
    base.currency = null;
    base.how =
      "Current positive inventory rows physically on hand (in_stock/reserved/damaged). Sold, archived, transferred and worker-custody in_production are excluded. Held and allocated stock are not called available. Different units are never added into one total.";
  } else if (definition.kind === "jobs") {
    const {rows:jobs}=await source('jobs');
    const open = jobs.filter(
      (j) =>
        j.status !== "completed" &&
        j.status !== "discarded" &&
        (!definition.location || j.workspace?.source === definition.location),
    );
    const workerIds = Array.from(new Set(open.map((j) => j.workspace?.worker).filter((w) => /^[0-9a-f-]{36}$/i.test(String(w || "")))));
    const workers = new Map<string, string>(
      (await inChunks(workerIds, async (chunk) =>
        (checked as (r: unknown) => any[])(await db.from("external_parties").select("id,name").eq("business_group_id", actor.businessGroupId).in("id", chunk)),
      )).map((w) => [w.id, String(w.name || "Karigar on record")]),
    );
    const legacy = open.filter((j) => !j.workspace).length;
    if (legacy)
      warnings.push(`${legacy} legacy job${legacy === 1 ? "" : "s"} without the current job lifecycle cannot be classified as overdue.`);
    rows = open
      .map((j) => {
        const remaining = jobRemaining(j.workspace),
          overdue = jobOverdue(j, bounds.today),
          karigar = j.workspace?.worker ? workers.get(j.workspace.worker) || "Karigar on record" : "No karigar recorded",
          pending = remaining.map((r) => `${r.quantity} ${r.unit}`).join(" · ") || (j.workspace ? "Nothing pending" : "Not recorded");
        return {
          id: j.id,
          label: j.workspace?.reference || j.id,
          href: `/production?job=${j.id}`,
          group: definition.group === "karigar"
            ? karigar
            : j.status === "draft" ? "Draft · not sent" : j.status === "active" ? "Sent · in progress" : j.status,
          due: j.workspace?.due || null,
          karigar,
          pending,
          overdue,
          detail: j.workspace
            ? `${karigar} · Due ${j.workspace.due || "not recorded"} · ${pending} still to come back${overdue ? " · overdue" : ""}`
            : "Legacy job; open its record for custody detail",
        } as SourceRow;
      })
      .filter((r) => !definition.overdue || r.overdue);
    base.measure = definition.overdue ? "Overdue jobs" : "Open jobs";
    base.total = rows.length;
    base.currency = null;
    base.how =
      "Current non-completed/non-discarded Production records. Overdue (jobs-overdue-v1) requires a sent (active) job, a recorded due date before today in the reporting timezone and output still to come back (expected minus returned, per unit). Drafts were not sent and are never overdue; unknown dates are not overdue. Expected, returned and accepted output stay separate; draft issue plans are not physical issues.";
  } else {
    if (definition.side !== "suppliers")
      try {
        await scope(actor, entity, "sales");
        const {rows:visits}=await source('payments');
        const balances = visits
          .filter(
            (v) =>
              Number(v.total) - Number(v.returned) - Number(v.paid) > 0 &&
              (!definition.location || v.location_id === definition.location),
          )
          .map((v) => {
            const h = v.document?.document?.h || {};
            const due = /^\d{4}-\d{2}-\d{2}$/.test(String(h.due_date || "")) ? String(h.due_date) : null;
            const overdue = !!due && due < bounds.today;
            return {
              id: v.id,
              label: h.customer_name || "Walk-in / unnamed",
              href: `/sales/record-sale?visit=${v.id}`,
              amount: (cents(v.total) - cents(v.returned) - cents(v.paid)) / 100,
              group: "Customer receivables",
              due,
              overdue,
              date: String(v.created_at || "").slice(0, 10) || undefined,
              detail: due
                ? `Balance due by ${due}${overdue ? " · overdue" : ""}`
                : "Outstanding · no due date recorded, so not labelled overdue",
            } as SourceRow;
          });
        const dated = balances.filter((b) => b.due).length;
        if (balances.length && dated < balances.length)
          warnings.push(`${balances.length - dated} of ${balances.length} outstanding balances have no recorded due date; they are outstanding, not overdue.`);
        rows = definition.overdue ? balances.filter((b) => b.overdue) : balances;
        if (definition.overdue) filters.push("Only balances past a recorded due date");
      } catch (e) {
        if (!(e instanceof AuthError) || e.status !== 403) throw e;
        if (definition.side === "customers") throw e;
        warnings.push("No permission to read customer receivables.");
        base.partial = true;
      }
    if (definition.side !== "customers")
      warnings.push(
        "Supplier outstanding balances unavailable: the purchase register is not a supplier-payment allocation ledger. Supplier invoices are not treated as unpaid merely because a payment is absent here.",
      );
    base.measure = "Customer receivables · suppliers separate";
    base.how =
      "Confirmed Sales visit total minus returned value minus actual recorded/applied payments. Credits are not counted twice. Supplier payables are never netted against receivables. A balance is overdue only when its sale records a ‘balance due by’ date that has passed; otherwise it is outstanding.";
    base.partial = definition.side !== "customers" || base.partial;
  }
  if (
    ["sales", "purchases", "suppliers", "payments"].includes(definition.kind)
  ) {
    const aligned = ["day", "week"].includes(definition.group)
      ? previous.map((r) => ({
          ...r,
          group: periodGroup(
            dateAdd(
              r.date!,
              Math.round(
                (Date.parse(bounds.from) - Date.parse(bounds.previousFrom)) /
                  86400000,
              ),
            ),
          ),
        }))
      : previous;
    Object.assign(base, aggregate(rows, aligned, definition.compare));
    if (
      definition.kind === "payments" &&
      (definition.side === "suppliers" ||
        warnings.includes("No permission to read customer receivables."))
    )
      base.total = null;
  }
  if (
    ["sales", "purchases"].includes(definition.kind) &&
    definition.group === "day"
  ) {
    // Prior days that align past the current range (e.g. 31 Aug vs a 30-day September)
    // stay in the previous total but are not drawn as extra current days.
    base.groups = base.groups.filter((g) => g.label >= bounds.from && g.label <= bounds.to);
    for (let date = bounds.from; date <= bounds.to; date = dateAdd(date, 1))
      if (!base.groups.some((g) => g.label === date))
        base.groups.push({ label: date, total: 0, previous: null });
    base.groups.sort((a, b) => a.label.localeCompare(b.label));
  }
  base.count = new Set(rows.map((r) => r.id)).size;
  base.sourceCount = rows.length;
  base.sources = rows;
  if (definition.period === "fixed") filters.push(`Dates: ${bounds.from} to ${bounds.to}`);
  if (
    bounds.to === bounds.today &&
    ["sales", "purchases"].includes(definition.kind)
  )
    warnings.push(
      "Today, so far. Current day is incomplete; comparison is not extrapolated.",
    );
  if (definition.compare && base.previous === 0)
    warnings.push("Not enough recorded history to compare yet.");
  if (base.sources.length > 20000)
    throw new AuthError(
      "Too many contributors for a saved snapshot. Narrow the report scope.",
      422,
    );
  return { ...base, findings: reportFindings({ ...base, id: "" }) };
}
/** Calculate and persist an immutable, private snapshot. Refreshing creates a new one. */
export async function executeReport(
  actor: OperationalActor,
  entity: string,
  input: unknown,
): Promise<ReportResult> {
  const result: ReportResult = { id: randomUUID(), ...(await calculateReport(actor, entity, input)) };
  checked(
    await intelligenceDB().from("intelligence_report_runs").insert({
      id: result.id,
      business_id: actor.businessId,
      user_id: actor.userId,
      entity_id: entity,
      definition: result.definition,
      result,
    }),
  );
  return { ...result, sources: result.sources.slice(0, 50) };
}
/** Reopen a private snapshot. Every contributing domain is re-authorised on each read. */
export async function reportSnapshot(
  actor: OperationalActor,
  id: string,
  offset = 0,
  full = false,
) {
  const row = (checked as (r: unknown) => any)(
    await intelligenceDB()
      .from("intelligence_report_runs")
      .select("*")
      .eq("id", id)
      .eq("business_id", actor.businessId)
      .eq("user_id", actor.userId)
      .maybeSingle(),
  );
  if (!row) throw new AuthError("Report snapshot not found", 404);
  for (const domain of reportDomains(row.definition)) await scope(actor, row.entity_id, domain);
  if (row.definition.kind === "payments" && row.definition.side !== "suppliers")
    await scope(actor, row.entity_id, "sales");
  const r = row.result as ReportResult;
  return { ...r, sources: full ? r.sources : r.sources.slice(offset, offset + 50) };
}
