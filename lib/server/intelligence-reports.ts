import { randomUUID } from "node:crypto";
import { intelligenceDB } from "./intelligence-database";
import { scope, checked } from "./intelligence-workspace";
import type { OperationalActor } from "./operational/authz";
import { AuthError } from "./auth";
import {
  REPORTS,
  reportDefinition,
  resolvePeriod,
  dateAdd,
  aggregate,
  cents,
  type Definition,
  type SourceRow,
  type ReportResult,
} from "@/lib/intelligence/reports";
export async function allRows(make: () => any): Promise<any[]> {
  const rows: any[] = [];
  for (let offset = 0; offset < 100000; offset += 1000) {
    const batch = checked<any[]>(await make().range(offset, offset + 999));
    rows.push(...batch);
    if (batch.length < 1000) return rows;
  }
  throw new AuthError(
    "This report exceeds the safe query limit. Narrow its scope; no incomplete total was returned.",
    422,
  );
}
export async function executeReport(
  actor: OperationalActor,
  entity: string,
  input: unknown,
): Promise<ReportResult> {
  const definition = reportDefinition(input),
    family = REPORTS.find((r) => r.kind === definition.kind)!;
  await scope(actor, entity, family.domain);
  const db = intelligenceDB(),
    branch = checked<any>(
      await db
        .from("company_entities")
        .select("*")
        .eq("id", entity)
        .maybeSingle(),
    );
  const timezone = branch.reporting_timezone || "UTC",
    asOf = new Date().toISOString(),
    bounds = resolvePeriod(definition, new Date(asOf), timezone),
    warnings: string[] = [];
  if(input&&typeof input==='object'&&!('version' in input)&&'from' in input)warnings.push('Legacy definition executed with recorded-v2 counting rules. Historical answers are unchanged; review How we counted before updating the saved definition.');
  if (!branch.reporting_timezone)
    warnings.push(
      "Business reporting timezone is not configured. Date bounds use UTC.",
    );
  if (definition.location) {
    const location = checked(
      await db
        .from("inventory_locations")
        .select("id")
        .eq("id", definition.location)
        .eq("company_entity_id", entity)
        .maybeSingle(),
    );
    if (!location) throw new AuthError("Location is not authorised", 403);
  }
  const base = {
    id: randomUUID(),
    definition,
    title: family.title,
    measure: "Invoice totals incl. tax",
    total: null,
    count: 0,
    groups: [],
    previous: null,
    change: null,
    asOf,
    ...bounds,
    timezone,
    how: "",
    warnings,
    sources: [],
    sourceCount: 0,
    entityId: entity,
    currency: "INR",
    partial: false,
  } as ReportResult;
  let rows: SourceRow[] = [],
    previous: SourceRow[] = [];
  async function source(family:string):Promise<Record<string,any[]>>{
    const result=await db.rpc('intelligence_report_source',{p_business:actor.businessId,p_group:actor.businessGroupId,p_entity:entity,p_family:family,p_from:definition.compare?bounds.previousFrom:bounds.from,p_to:bounds.to});
    if(result.error?.message.includes('report_scope_too_large'))throw new AuthError('This report exceeds the 20,000-source safety limit. Narrow its scope; no partial total was returned.',422);
    return checked(result);
  }
  const periodGroup = (date: string) =>
    definition.group === "day"
      ? date
      : definition.group === "week"
        ? dateAdd(date, -((new Date(date + "T12:00:00Z").getUTCDay() + 6) % 7))
        : "All records";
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
          const snapshot = l.snapshot || {},
            category = String(snapshot.category || "Unclassified");
          if (
            definition.category &&
            category.toLowerCase() !== definition.category.toLowerCase()
          )
            continue;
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
              ? category
              : definition.group === "type"
                ? type
                : definition.group === "product"
                  ? String(snapshot.name || "Unknown product")
                  : definition.group === "customer"
                    ? sale.customer_id || "Walk-in"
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
              ? sale.customer_id || "Walk-in"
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
        detail: r.stage,
      });
    }
    base.how =
      "Received/posted purchase receipt records matched to purchase_entries, invoice date and recorded invoice total incl. tax. Cancelled records excluded. Gross purchases, not payments or net returns. Drafts not yet received excluded.";
    if (definition.kind === "suppliers")
      warnings.push(
        "On-time and quality rates are unavailable: validated promise dates, inspection outcomes and denominator rules are not established. Recorded purchase value is shown; no supplier score is inferred.",
      );
  } else if (definition.kind === "unsold") {
    await scope(actor,entity,"sales");
    const [{sales,lines},{rows:stock}]=await Promise.all([source('sales'),source('stock')]);
    if(!sales.length)throw new AuthError('Sales coverage cannot be established for this period. No products were labelled unsold.',422);
    const byVisit=new Map<string,typeof lines>();
    for(const line of lines){const group=byVisit.get(line.visit_id)||[];group.push(line);byVisit.set(line.visit_id,group);}
    if(sales.some(s=>{const group=byVisit.get(s.sales_visit_id)||[];return !s.sales_visit_id||!group.length||group.some(l=>!l.product_id)||group.reduce((n,l)=>n+cents(l.total),0)!==cents(s.total);}))throw new AuthError('Product-level sales coverage is incomplete. No products were labelled unsold.',422);
    const visitIds=new Set(sales.map(s=>s.sales_visit_id));
    const sold=new Set(lines.filter(l=>visitIds.has(l.visit_id)).map(l=>l.product_id));
    const available=stock.filter(s=>s.status==='in_stock'&&Number(s.quantity)>0&&!s.metadata?.reservation&&!s.metadata?.condition&&(!definition.location||s.location_id===definition.location)&&!sold.has(s.product_id));
    const ids=Array.from(new Set(available.map(s=>s.product_id)));
    if(ids.length>1000)throw new AuthError('Too many products; narrow the location scope.',422);
    const products=ids.length?checked(await db.from('products').select('id,title,category,internal_code,barcode,metadata').eq('business_group_id',actor.businessGroupId).in('id',ids)):[];
    for(const p of products){
      if(definition.category&&!String(p.category||'').toLowerCase().includes(definition.category.toLowerCase()))continue;
      const quantities=new Map<string,number>();for(const s of available.filter(s=>s.product_id===p.id)){const unit=s.metadata?.unit||'unit not recorded';quantities.set(unit,(quantities.get(unit)||0)+Number(s.quantity));}
      for(const [unit,quantity] of Array.from(quantities))rows.push({id:p.id,label:p.title,href:`/more/products/${p.id}`,quantity,unit,group:p.category||'Unclassified',detail:`${p.metadata?.business_product_code||p.internal_code||p.barcode||'Code pending'} · 0 recorded sales`});
    }
    base.currency=null;base.total=null;base.measure='Available stock with zero recorded gross sales';
    base.how='Current positive in-stock rows, excluding reservations and condition holds. Zero recorded gross sales in the selected period; returned sales are not treated as never sold. Product-level sales links are required. Units remain separate. This describes recorded activity, not completeness of offline trading records.';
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
    rows = jobs
      .filter(
        (j) =>
          j.status !== "completed" &&
          j.status !== "discarded" &&
          (!definition.overdue ||
            (j.workspace?.due && j.workspace.due < bounds.today)) &&
          (!definition.location || j.workspace?.source === definition.location),
      )
      .map((j) => ({
        id: j.id,
        label: j.workspace?.reference || j.id,
        href: `/production?job=${j.id}`,
        group: j.status,
        detail: j.workspace
          ? `Due ${j.workspace.due || "not recorded"} · ${j.workspace.inputs?.map((i: any) => `${i.quantity} ${i.unit} issued plan`).join(", ") || "No issue plan"} · ${j.workspace.outputs?.map((o: any) => `${o.returned} returned / ${o.accepted} accepted ${o.unit}`).join(", ") || "No receipts"}`
          : "Legacy job; open its record for custody detail",
      }));
    base.measure = "Open jobs";
    base.total = rows.length;
    base.currency = null;
    base.how =
      "Current non-completed/non-discarded Production records. Overdue requires a recorded due date before today; unknown dates are not overdue. Expected output, returned output and accepted output are separate; draft issue plans are not physical issues.";
  } else {
    if (definition.side !== "suppliers")
      try {
        await scope(actor, entity, "sales");
        const {rows:visits}=await source('payments');
        rows = visits
          .filter(
            (v) =>
              Number(v.total) - Number(v.returned) - Number(v.paid) > 0 &&
              (!definition.location || v.location_id === definition.location),
          )
          .map((v) => ({
            id: v.id,
            label: v.document.document.h.customer_name || "Walk-in",
            href: `/sales/record-sale?visit=${v.id}`,
            amount: (cents(v.total) - cents(v.returned) - cents(v.paid)) / 100,
            group: "Customer receivables",
            detail:
              "Current sale balance; due date not established, not labelled overdue",
          }));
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
      "Confirmed Sales visit total minus returned value minus actual recorded/applied payments. Credits are not counted twice. Supplier payables are never netted against receivables. No overdue inference without a due date.";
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
    for (let date = bounds.from; date <= bounds.to; date = dateAdd(date, 1))
      if (!base.groups.some((g) => g.label === date))
        base.groups.push({ label: date, total: 0, previous: null });
    base.groups.sort((a, b) => a.label.localeCompare(b.label));
  }
  base.count = new Set(rows.map((r) => r.id)).size;
  base.sourceCount = rows.length;
  base.sources = rows;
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
  checked(
    await db.from("intelligence_report_runs").insert({
      id: base.id,
      business_id: actor.businessId,
      user_id: actor.userId,
      entity_id: entity,
      definition,
      result: base,
    }),
  );
  return { ...base, sources: base.sources.slice(0, 50) };
}
export async function reportSnapshot(
  actor: OperationalActor,
  id: string,
  offset = 0,
) {
  const row = checked<any>(
    await intelligenceDB()
      .from("intelligence_report_runs")
      .select("*")
      .eq("id", id)
      .eq("business_id", actor.businessId)
      .eq("user_id", actor.userId)
      .maybeSingle(),
  );
  if (!row) throw new AuthError("Report snapshot not found", 404);
  await scope(
    actor,
    row.entity_id,
    REPORTS.find((r) => r.kind === row.definition.kind)!.domain,
  );
  if(row.definition.kind==='unsold')await scope(actor,row.entity_id,'sales');
  if (row.definition.kind === "payments" && row.definition.side !== "suppliers")
    await scope(actor, row.entity_id, "sales");
  const r = row.result as ReportResult;
  return { ...r, sources: r.sources.slice(offset, offset + 50) };
}
