import { sourceMigrationEnabled } from "./migration/access";
import { randomUUID } from "node:crypto";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { connectionScope } from "./connection-scope";
import { getBridgeStore } from "./store";
import { BridgeError, enqueuePlan } from "./service";
import {
  shopDatasets,
  shopHash,
  shopPlan,
  validateShopPage,
  type ShopDataset,
  type ShopQuery,
  isShopDate,
  type ShopReply,
} from "./erp/tally-shop";
import {
  ledgerRole,
  reconcileShop,
  expectedShopVoucher,
  type ShopRow,
} from "./shop-reconciliation";
import { scalarText } from "./erp/xml";
import type { AgentDevice } from "./service";
import type { BridgeContext, ErpConnectionRow, SyncJobRow } from "./types";
type HistoricalCounts = {
  sales: number;
  purchases: number;
  other: number;
  duplicates: number;
};
type Run = {
  id: string;
  business_id: string;
  connection_id: string;
  connection_scope: string;
  as_of: string;
  from_date: string | null;
  requested_by: string;
  status: string;
  report:
    | (ReturnType<typeof reconcileShop> & {
        historical?: HistoricalCounts;
        fromDate?: string;
        asOf?: string;
        leaseId?: string;
        leaseUntil?: string;
      })
    | null;
  issue: string | null;
};
type Task = {
  id: string;
  run_id: string;
  task_key: string;
  query: ShopQuery;
  status: string;
  job_id: string | null;
  summary: {
    count: number;
    maxId: number;
    versionTotal: string;
    expanded?: boolean;
  } | null;
  reply_hash: string | null;
  record_count: number;
};
const db = () => createSupabaseAdminClient();
function checked<T>(r: { data: T; error: unknown }): T {
  if (r.error)
    throw new BridgeError(
      "Shop import database unavailable. Check the local database connection and shop import migrations.",
      503,
    );
  return r.data;
}
async function connection(ctx: BridgeContext, id: string) {
  if (!ctx.canManage) throw new BridgeError("Owner or admin required.", 403);
  const [c] = await getBridgeStore().select<ErpConnectionRow>(
    "erp_connections",
    {
      business_id: ctx.businessId,
      id,
      provider: "tally",
      disconnected_at: null,
    },
  );
  if (!c || !c.config.companyGuid)
    throw new BridgeError("Verify the selected Tally company first.", 409);
  return c;
}
export async function startShopImport(
  ctx: BridgeContext,
  id: string,
  requestId: string,
  asOf: string,
  fromDate?: string,
) {
  const c = await connection(ctx, id);
  if (
    !/^[0-9a-f-]{36}$/i.test(requestId) ||
    !isShopDate(asOf) ||
    (fromDate !== undefined && (!isShopDate(fromDate) || fromDate > asOf)) ||
    asOf > new Date().toISOString().slice(0, 10)
  )
    throw new BridgeError("Choose a valid snapshot date and request identity.");
  const prior = checked(
    await db()
      .from("bridge_shop_runs")
      .select("*")
      .eq("business_id", ctx.businessId)
      .eq("id", requestId)
      .maybeSingle(),
  ) as Run | null;
  if (prior) {
    if (
      prior.connection_id !== id ||
      prior.as_of !== asOf ||
      (prior.from_date ?? null) !== (fromDate ?? null) ||
      prior.connection_scope !== connectionScope(c)
    )
      throw new BridgeError(
        "Import identity already used with different settings.",
        409,
      );
    await advanceShopImport(c, prior);
    return prior;
  }
  const active = checked(
    await db()
      .from("bridge_shop_runs")
      .select("*")
      .eq("business_id", ctx.businessId)
      .eq("connection_id", id)
      .eq("status", "reading")
      .maybeSingle(),
  ) as Run | null;
  if (active) {
    if (
      active.as_of !== asOf ||
      (active.from_date ?? null) !== (fromDate ?? null) ||
      active.connection_scope !== connectionScope(c)
    )
      throw new BridgeError(
        "Finish the active shop scan before starting another date range.",
        409,
      );
    await advanceShopImport(c, active);
    return active;
  }
  const r = {
    id: requestId,
    business_id: ctx.businessId,
    connection_id: id,
    connection_scope: connectionScope(c),
    as_of: asOf,
    from_date: fromDate ?? null,
    requested_by: ctx.userId,
    status: "reading",
  };
  const inserted = await db().from("bridge_shop_runs").insert(r);
  if (inserted.error?.code === "23505") {
    // A racing start may have created the same run, a competing scan, or a
    // request ID outside this business. Resolve only a visible scoped winner.
    const winner = checked(
      await db()
        .from("bridge_shop_runs")
        .select("*")
        .eq("business_id", ctx.businessId)
        .eq("connection_id", id)
        .eq("id", requestId)
        .maybeSingle(),
    ) as Run | null;
    if (
      !winner ||
      winner.connection_scope !== r.connection_scope ||
      winner.as_of !== asOf ||
      winner.from_date !== r.from_date
    )
      throw new BridgeError(
        "Another shop scan claimed this request. Refresh the saved scans.",
        409,
      );
    await advanceShopImport(c, winner);
    return winner;
  }
  checked(inserted);
  await advanceShopImport(c, r as Run);
  return r;
}
async function addTask(r: Run, key: string, q: ShopQuery) {
  checked(
    await db()
      .from("bridge_shop_tasks")
      .upsert(
        { business_id: r.business_id, run_id: r.id, task_key: key, query: q },
        { onConflict: "run_id,task_key", ignoreDuplicates: true },
      ),
  );
}
async function readTasks(r: Run) {
  const all: Task[] = [];
  for (let offset = 0; ; offset += 500) {
    const page = checked(
      await db()
        .from("bridge_shop_tasks")
        .select("*")
        .eq("business_id", r.business_id)
        .eq("run_id", r.id)
        .order("task_key")
        .range(offset, offset + 499),
    ) as Task[];
    all.push(...page);
    if (page.length < 500) return all;
    if (offset > 200000) throw Error("Shop task limit exceeded");
  }
}
async function addTasks(
  r: Run,
  rows: { task_key: string; query: ShopQuery }[],
) {
  for (let i = 0; i < rows.length; i += 500)
    checked(
      await db()
        .from("bridge_shop_tasks")
        .upsert(
          rows
            .slice(i, i + 500)
            .map((v) => ({ ...v, business_id: r.business_id, run_id: r.id })),
          { onConflict: "run_id,task_key", ignoreDuplicates: true },
        ),
    );
}
async function records(r: Run) {
  const out: ShopRow[] = [];
  let from = 0,
    bytes = 0;
  for (;;) {
    const page = checked(
      await db()
        .from("bridge_shop_records")
        .select("dataset,source_id,source_version,master_id,name,data")
        .eq("business_id", r.business_id)
        .eq("run_id", r.id)
        .neq("dataset", "vouchers")
        .order("dataset")
        .order("source_id")
        .range(from, from + 99),
    ) as {
      dataset: ShopDataset;
      source_id: string;
      source_version: string;
      master_id: number;
      name: string;
      data: Record<string, unknown>;
    }[];
    bytes += Buffer.byteLength(JSON.stringify(page), "utf8");
    if (bytes > 64_000_000)
      throw Error(
        "Master and outstanding-bill evidence exceeds the bounded reconciliation size. No partial baseline was published.",
      );
    out.push(
      ...page.map((v) => ({
        dataset: v.dataset,
        sourceId: v.source_id,
        version: v.source_version,
        masterId: v.master_id,
        name: v.name,
        data: v.data,
      })),
    );
    if (page.length < 100) return out;
    from += 100;
    if (from > 2000000) throw Error("Shop exceeds supported import size");
  }
}
async function currentOwner(business: string, user: string) {
  const p = await db()
    .from("user_profiles")
    .select("role")
    .eq("business_id", business)
    .eq("user_id", user)
    .maybeSingle();
  return !p.error && ["owner", "admin"].includes(p.data?.role || "");
}
export async function shopReadAllowed(j: SyncJobRow) {
  if (j.entity_type !== "shop_import" || !j.entity_id) return false;
  const t = await db()
    .from("bridge_shop_tasks")
    .select("run_id")
    .eq("business_id", j.business_id)
    .eq("id", j.entity_id)
    .maybeSingle();
  if (t.error || !t.data) return false;
  const r = await db()
    .from("bridge_shop_runs")
    .select("requested_by,status,connection_scope")
    .eq("business_id", j.business_id)
    .eq("id", t.data.run_id)
    .maybeSingle();
  return (
    !r.error &&
    r.data?.status === "reading" &&
    r.data?.connection_scope === j.connection_scope &&
    (await currentOwner(j.business_id, r.data.requested_by))
  );
}
async function originalVoucherRows(r: Run, ids: string[]) {
  const found = new Map<string, ShopRow>();
  let bytes = 0;
  for (let start = 0; start < ids.length; start += 2) {
    const expressions = ids
      .slice(start, start + 2)
      .flatMap((id) =>
        [
          JSON.stringify({ REMOTEGUID: id }),
          JSON.stringify({ REMOTEGUID: { "#text": id } }),
          JSON.stringify({ "@_REMOTEID": id }),
          JSON.stringify({ GUID: id }),
          JSON.stringify({ GUID: { "#text": id } }),
        ].map((value) => `data.cs.${value}`),
      );
    for (let offset = 0; ; offset += 20) {
      const page =
        checked(
          await db()
            .from("bridge_shop_records")
            .select("dataset,source_id,source_version,master_id,name,data")
            .eq("business_id", r.business_id)
            .eq("run_id", r.id)
            .eq("dataset", "vouchers")
            .or(expressions.join(","))
            .order("source_id")
            .range(offset, offset + 19),
        ) || [];
      bytes += Buffer.byteLength(JSON.stringify(page), "utf8");
      if (bytes > 64_000_000)
        throw Error(
          "Original-voucher evidence exceeds the bounded reconciliation size. No partial baseline was published.",
        );
      for (const v of page)
        found.set(v.source_id, {
          dataset: "vouchers",
          sourceId: v.source_id,
          version: v.source_version,
          masterId: v.master_id,
          name: v.name,
          data: v.data,
        });
      if (page.length < 20) break;
    }
  }
  return [...found.values()];
}
async function canonicalStock(r: Run, c: ErpConnectionRow) {
  const identities: { source_id: string; canonical_id: string }[] = [];
  for (let offset = 0; ; offset += 500) {
    const page =
      checked(
        await db()
          .from("bridge_current_source_records")
          .select("source_id,canonical_id")
          .eq("business_id", r.business_id)
          .eq("connection_id", c.id)
          .eq("connection_scope", r.connection_scope)
          .eq("kind", "product")
          .eq("decision", "linked")
          .order("source_id")
          .range(offset, offset + 499),
      ) || [];
    identities.push(...page);
    if (page.length < 500) break;
  }
  if (!identities.length) return [];
  const binding = checked(
    await db()
      .from("bridge_automation")
      .select("company_entity_id")
      .eq("business_id", r.business_id)
      .eq("connection_id", c.id)
      .eq("connection_scope", r.connection_scope)
      .maybeSingle(),
  );
  if (!binding) return [];
  const result: { sourceId: string; quantity: number; canonicalId: string }[] =
    [];
  for (let i = 0; i < identities.length; i += 80) {
    const chunk = identities.slice(i, i + 80),
      totals = new Map<string, number>();
    for (let offset = 0; ; offset += 500) {
      const units =
        checked(
          await db()
            .from("inventory_units")
            .select("id,product_id,quantity")
            .eq("company_entity_id", binding.company_entity_id)
            .eq("status", "in_stock")
            .in(
              "product_id",
              chunk.map((v) => v.canonical_id),
            )
            .order("id")
            .range(offset, offset + 499),
        ) || [];
      for (const unit of units)
        totals.set(
          unit.product_id,
          (totals.get(unit.product_id) || 0) + Number(unit.quantity),
        );
      if (units.length < 500) break;
    }
    for (const link of chunk)
      result.push({
        sourceId: link.source_id,
        canonicalId: link.canonical_id,
        quantity: totals.get(link.canonical_id) || 0,
      });
  }
  return result;
}
/** A compare-and-set lease keeps overlapping post-response polls from doing
 * the same scan/reconciliation work. The durable tasks survive timeout/restart. */
export async function advanceShopImport(c: ErpConnectionRow, r: Run) {
  if (r.status !== "reading") return;
  if (r.report?.leaseUntil && Date.parse(r.report.leaseUntil) > Date.now())
    return;
  const leaseId = randomUUID(),
    lease = {
      hash: "",
      blocking: 0,
      counts: {},
      balances: [],
      inventory: [],
      links: [],
      issues: [],
      leaseId,
      leaseUntil: new Date(Date.now() + 300000).toISOString(),
    };
  let claim = db()
    .from("bridge_shop_runs")
    .update({ report: lease })
    .eq("business_id", r.business_id)
    .eq("id", r.id)
    .eq("status", "reading");
  claim = r.report?.leaseId
    ? claim.eq("report->>leaseId", r.report.leaseId)
    : claim.is("report", null);
  const acquired = checked(await claim.select("id"));
  if (!acquired?.length) return;
  try {
    await advanceUnlocked(c, { ...r, report: lease });
  } finally {
    await db()
      .from("bridge_shop_runs")
      .update({ report: null })
      .eq("business_id", r.business_id)
      .eq("id", r.id)
      .eq("status", "reading")
      .eq("report->>leaseId", leaseId);
  }
}
async function advanceUnlocked(c: ErpConnectionRow, r: Run) {
  if (r.status !== "reading") return;
  if (!(await currentOwner(r.business_id, r.requested_by))) {
    await failRun(r, "The owner no longer authorises this shop read.");
    return;
  }
  if (c.disconnected_at || r.connection_scope !== connectionScope(c)) {
    checked(
      await db()
        .from("bridge_shop_runs")
        .update({
          status: "conflict",
          issue: "Company or device changed during import.",
        })
        .eq("business_id", r.business_id)
        .eq("id", r.id),
    );
    return;
  }
  let tasks = await readTasks(r);
  if (!tasks.length) {
    for (const dataset of Object.keys(shopDatasets).filter(
      (k) => !["bills", "batches"].includes(k),
    ) as ShopDataset[])
      await addTask(r, `${dataset}:summary`, {
        dataset,
        mode: "summary",
        from: 0,
        to: 0,
        asOf: r.as_of,
        ...(dataset === "vouchers" && r.from_date
          ? { fromDate: r.from_date }
          : {}),
      });
    return;
  }
  // Recover dispatch after response loss using the task's stable sync-job key.
  for (const task of tasks.filter((t) => t.status === "pending").slice(0, 3)) {
    const job = await enqueuePlan(r.business_id, c, shopPlan(c, task.query), {
      requestedBy: r.requested_by,
      entityType: "shop_import",
      entityId: task.id,
      idempotencyKey: `shop:${r.id}:${task.id}`,
      maxAttempts: 3,
    });
    checked(
      await db()
        .from("bridge_shop_tasks")
        .update({ job_id: job.id, status: "queued" })
        .eq("business_id", r.business_id)
        .eq("id", task.id)
        .eq("status", "pending"),
    );
  }
  for (const task of tasks.filter((t) => t.status === "queued")) {
    const [job] = await getBridgeStore().select<SyncJobRow>("sync_jobs", {
      business_id: r.business_id,
      id: task.job_id!,
    });
    if (job?.status === "failed") {
      const q = task.query;
      if (
        ["response_too_large"].includes(job.error_code || "") &&
        q.mode === "page" &&
        q.to - q.from > 1 &&
        !task.task_key.startsWith("verify:")
      ) {
        const mid = Math.floor((q.from + q.to) / 2);
        await addTask(r, `${task.task_key}:a`, { ...q, to: mid });
        await addTask(r, `${task.task_key}:b`, { ...q, from: mid });
        checked(
          await db()
            .from("bridge_shop_tasks")
            .update({ status: "split" })
            .eq("business_id", r.business_id)
            .eq("id", task.id),
        );
      } else {
        checked(
          await db()
            .from("bridge_shop_runs")
            .update({
              status: "failed",
              issue:
                job.error_message ||
                "A shop read failed; previous published baseline is unchanged.",
            })
            .eq("business_id", r.business_id)
            .eq("id", r.id),
        );
        return;
      }
    }
  }
  // Summary ranges cover the entire native MasterID domain, including gaps.
  for (const t of tasks.filter(
    (t) =>
      t.status === "completed" &&
      t.query.mode === "summary" &&
      !t.task_key.startsWith("verify:") &&
      !t.summary?.expanded,
  )) {
    const n = t.summary!;
    if (n.maxId > 10000000)
      throw Error(
        "Shop MasterID range exceeds supported scan; no partial baseline is published",
      );
    const pages: { task_key: string; query: ShopQuery }[] = [];
    if (n.maxId > 0)
      for (let from = 0; from < n.maxId; from += 128)
        pages.push({
          task_key: `${t.query.dataset}:page:${from}`,
          query: {
            ...t.query,
            mode: "page",
            from,
            to: Math.min(from + 128, n.maxId),
          },
        });
    else
      pages.push({
        task_key: `${t.query.dataset}:page:all`,
        query: { ...t.query, mode: "page" },
      });
    await addTasks(r, pages);
    checked(
      await db()
        .from("bridge_shop_tasks")
        .update({ summary: { ...n, expanded: true } })
        .eq("business_id", r.business_id)
        .eq("id", t.id),
    );
  }
  tasks = await readTasks(r);
  if (tasks.some((t) => !["completed", "split"].includes(t.status))) return;
  const rows = await records(r);
  const groups = new Map(
    rows
      .filter((v) => v.dataset === "groups")
      .map((v) => [v.name, scalarText(v.data.PARENT) || ""]),
  );
  // Bills are read per party; batches per item. Their source identities include
  // the parent GUID, so identical invoice/batch names across parties cannot merge.
  for (const row of rows) {
    const dataset =
      row.dataset === "items"
        ? "batches"
        : row.dataset === "ledgers" &&
            ["customer", "supplier"].includes(
              ledgerRole(scalarText(row.data.PARENT) || "", groups),
            )
          ? "bills"
          : null;
    if (dataset)
      await addTask(r, `${dataset}:parent:${row.sourceId}`, {
        dataset,
        mode: "page",
        from: 0,
        to: 0,
        asOf: r.as_of,
        parent: row.name,
        parentId: row.sourceId,
      });
  }
  tasks = await readTasks(r);
  if (tasks.some((t) => !["completed", "split"].includes(t.status))) return;
  // A second complete pass checks content, not merely the largest ALTERID.
  for (const t of tasks.filter(
    (t) => t.status === "completed" && !t.task_key.startsWith("verify:"),
  ))
    await addTask(r, `verify:${t.task_key}`, t.query);
  tasks = await readTasks(r);
  if (tasks.some((t) => !["completed", "split"].includes(t.status))) return;
  for (const t of tasks.filter(
    (t) => t.task_key.endsWith(":summary") && !t.task_key.startsWith("verify:"),
  )) {
    const count = tasks
      .filter(
        (p) =>
          p.query.dataset === t.query.dataset &&
          p.query.mode === "page" &&
          p.status === "completed" &&
          !p.task_key.startsWith("verify:"),
      )
      .reduce((n, p) => n + p.record_count, 0);
    if (count !== t.summary?.count) {
      await failRun(
        r,
        "Source count changed or some native objects have no usable MasterID. Rescan before approving.",
      );
      return;
    }
  }
  const current = await records(r),
    company = current.filter(
      (v) => v.dataset === "company" && v.name === String(c.config.company),
    );
  if (
    company.length !== 1 ||
    scalarText(company[0].data.GUID) !== c.config.companyGuid
  ) {
    await failRun(
      r,
      "Selected company identity was not present in the complete shop read.",
    );
    return;
  }
  const writeJobs: {
    operation: string;
    request: { body?: string };
    result: unknown;
  }[] = [];
  let writeBytes = 0;
  for (let offset = 0; ; offset += 20) {
    const page =
      checked(
        await db()
          .from("sync_jobs")
          .select("operation,entity_id,request,result")
          .eq("business_id", r.business_id)
          .eq("connection_id", c.id)
          .eq("is_idempotent", false)
          .eq("status", "completed")
          .order("id")
          .range(offset, offset + 19),
      ) || [];
    writeBytes += Buffer.byteLength(JSON.stringify(page), "utf8");
    if (writeBytes > 64_000_000)
      throw Error(
        "Original request evidence exceeds the bounded reconciliation size. No partial baseline was published.",
      );
    writeJobs.push(...page);
    if (page.length < 20) break;
  }
  // Parse expected identities from the saved, bounded request; no new ERP write.
  const known = writeJobs.flatMap((j) => {
    const expected = expectedShopVoucher(j.request?.body || "");
    return expected &&
      expected.facts.date <= r.as_of.replace(/-/g, "") &&
      (!r.from_date || expected.facts.date >= r.from_date.replace(/-/g, ""))
      ? [expected]
      : [];
  });
  const originals = await originalVoucherRows(r, [
    ...new Set(known.map((v) => v.remoteId)),
  ]);
  const report: NonNullable<Run["report"]> = reconcileShop(
    [...current, ...originals],
    known,
    await canonicalStock(r, c),
  );
  const voucherCount = tasks.find((t) => t.task_key === "vouchers:summary")
    ?.summary?.count;
  if (r.from_date) {
    report.historical = checked(
      await db().rpc("bridge_shop_voucher_preview", {
        p_business: r.business_id,
        p_run: r.id,
      }),
    ) as HistoricalCounts;
    if (
      report.historical.sales +
        report.historical.purchases +
        report.historical.other !==
      voucherCount
    )
      throw Error("Historical review counts differ from the verified source.");
    report.fromDate = r.from_date;
    report.asOf = r.as_of;
  }
  if (voucherCount !== undefined) {
    report.counts.vouchers = voucherCount;
    const { hash: _hash, ...facts } = report;
    void _hash;
    report.hash = shopHash(facts);
  }
  // A stable complete source read is evidence even if an original native voucher
  // now conflicts with Threadflo's operational reconciliation. Keep those authorities separate.
  const captureFacts={...report,sourceCapture:{version:1,complete:true,companyGuid:c.config.companyGuid}};
  const {hash:_captureHash,...captureBody}=captureFacts;void _captureHash;
  const captureReport={...captureBody,hash:shopHash(captureBody)};
  checked(
    await db()
      .from("bridge_shop_runs")
      .update({
        status: report.blocking ? "conflict" : "ready",
        report:await sourceMigrationEnabled(c.business_id,db()) ? captureReport : report,
        issue: report.blocking
          ? "Resolve original-voucher conflicts before publishing."
          : null,
      })
      .eq("business_id", r.business_id)
      .eq("id", r.id)
      .eq("status", "reading"),
  );
}
async function failRun(r: Run, issue: string) {
  checked(
    await db()
      .from("bridge_shop_runs")
      .update({ status: "conflict", issue })
      .eq("business_id", r.business_id)
      .eq("id", r.id)
      .eq("status", "reading"),
  );
}
export async function stageShopReply(
  c: ErpConnectionRow,
  j: SyncJobRow,
  reply: ShopReply,
) {
  const t = checked(
    await db()
      .from("bridge_shop_tasks")
      .select("*")
      .eq("business_id", c.business_id)
      .eq("id", j.entity_id!)
      .single(),
  ) as Task;
  if (!(await shopReadAllowed(j)))
    throw new BridgeError("Shop read authorisation changed.", 409);
  const value = validateShopPage(t.query, reply),
    hash = shopHash(value);
  if (t.task_key.startsWith("verify:")) {
    const original = checked(
      await db()
        .from("bridge_shop_tasks")
        .select("reply_hash")
        .eq("business_id", c.business_id)
        .eq("run_id", t.run_id)
        .eq("task_key", t.task_key.slice(7))
        .single(),
    );
    if (!original || original.reply_hash !== hash) {
      const r = checked(
        await db()
          .from("bridge_shop_runs")
          .select("*")
          .eq("business_id", c.business_id)
          .eq("id", t.run_id)
          .single(),
      ) as Run;
      await failRun(
        r,
        "Tally changed during the two-pass read. Previous baseline is unchanged; start a new scan.",
      );
      throw new BridgeError("Shop snapshot changed during verification.", 409);
    }
  }
  const data =
    Array.isArray(value) && !t.task_key.startsWith("verify:")
      ? value.map((v) => ({ ...v, hash: shopHash(v.data) }))
      : [];
  const result = await db().rpc("bridge_stage_shop_page", {
    p_business: c.business_id,
    p_task: t.id,
    p_job: j.id,
    p_hash: hash,
    p_records: data,
    p_summary: !Array.isArray(value) ? value : null,
  });
  if (result.error)
    throw new BridgeError(
      "Shop page could not be saved; source evidence was retained for review.",
      409,
    );
}
export async function pumpShopImports(device: AgentDevice) {
  if (getBridgeStore().kind !== "supabase") return;
  const connections = await getBridgeStore().select<ErpConnectionRow>(
    "erp_connections",
    {
      business_id: device.business_id,
      device_id: device.id,
      disconnected_at: null,
    },
  );
  if (!connections.length) return;
  const pending = await db()
    .from("bridge_shop_runs")
    .select("*")
    .eq("business_id", device.business_id)
    .in(
      "connection_id",
      connections.map((c) => c.id),
    )
    .eq("status", "reading")
    .limit(2);
  // Existing deployments may poll before the owner applies the new migration.
  if (pending.error) {
    if (["42P01", "PGRST205"].includes(pending.error.code)) return;
    return;
  }
  for (const r of pending.data as Run[]) {
    const c = connections.find((c) => c.id === r.connection_id);
    if (c) {
      try {
        await advanceShopImport(c, r);
      } catch {
        await db()
          .from("bridge_shop_runs")
          .update({
            status: "failed",
            issue:
              "The shop scan stopped before completion. Existing accounting queues and the published baseline are unchanged.",
          })
          .eq("business_id", r.business_id)
          .eq("id", r.id)
          .eq("status", "reading");
      }
    }
  }
}
export async function shopImportState(
  ctx: BridgeContext,
  id: string,
  runId?: string,
  dataset?: string,
  after?: string,
  search?: string,
  recordId?: string,
) {
  const c = await connection(ctx, id);
  const runs =
    checked(
      await db()
        .from("bridge_shop_runs")
        .select("id,status,as_of,from_date")
        .eq("business_id", ctx.businessId)
        .eq("connection_id", id)
        .order("created_at", { ascending: false })
        .limit(10),
    ) || [];
  const selectedId = runId || runs[0]?.id;
  const r = selectedId
    ? (checked(
        await db()
          .from("bridge_shop_runs")
          .select("*")
          .eq("business_id", ctx.businessId)
          .eq("connection_id", id)
          .eq("id", selectedId)
          .maybeSingle(),
      ) as Run | null)
    : null;
  if (!r)
    return {
      company: c.config.company,
      runs,
      run: null,
      tasks: [],
      rows: [],
      next: null,
    };
  if (r.connection_scope !== connectionScope(c))
    throw new BridgeError(
      "The source company or device changed. Start a new shop scan.",
      409,
    );
  const tasks = (await readTasks(r)).map((t) => ({
    task_key: t.task_key,
    status: t.status,
    record_count: t.record_count,
  }));
  let query = db()
    .from("bridge_shop_records")
    .select(recordId ? "*" : "source_id,source_version,dataset,name")
    .eq("business_id", ctx.businessId)
    .eq("run_id", r.id)
    .eq("dataset", dataset && dataset in shopDatasets ? dataset : "ledgers")
    .order("source_id")
    .limit(101);
  if (recordId) query = query.eq("source_id", recordId).limit(1);
  if (after && !recordId) query = query.gt("source_id", after);
  if (search?.trim())
    query = query.ilike(
      "name",
      `%${search
        .trim()
        .slice(0, 100)
        .replace(/[\\%_]/g, "\\$&")}%`,
    );
  const page =
      checked(
        await query.returns<
          {
            source_id: string;
            source_version: string;
            dataset: string;
            name: string;
            data?: Record<string, unknown>;
          }[]
        >(),
      ) || [],
    rows = page.slice(0, 100);
  const branches =
    checked(
      await db()
        .from("company_entities")
        .select("id,name,business_groups!inner(auth_business_id)")
        .eq("business_groups.auth_business_id", ctx.businessId),
    ) || [];
  const report =
    r.report && !r.report.leaseId
      ? {
          ...r.report,
          balances: r.report.balances.slice(0, 100),
          inventory: r.report.inventory.slice(0, 100),
          links: r.report.links.slice(0, 100),
          issues: r.report.issues.slice(0, 100),
          coverage: {
            balances: r.report.balances.length,
            inventory: r.report.inventory.length,
            links: r.report.links.length,
            issues: r.report.issues.length,
          },
        }
      : null;
  return {
    company: c.config.company,
    runs,
    sourceMigrationEnabled: await sourceMigrationEnabled(ctx.businessId, db()),
    run: { ...r, report },
    tasks: tasks.slice(0, 200),
    progress: {
      total: tasks.length,
      completed: tasks.filter((t) => ["completed", "split"].includes(t.status))
        .length,
    },
    rows: rows.map(row => ({ ...row, kind: row.dataset === "ledgers" ? r.report?.balances.find(b => b.sourceId === row.source_id)?.kind : undefined })),
    branches,
    next: page.length > 100 ? rows[rows.length - 1].source_id : null,
  };
}
async function scopedRun(ctx: BridgeContext, id: string, runId: string) {
  await connection(ctx, id);
  const r = checked(
    await db()
      .from("bridge_shop_runs")
      .select("id")
      .eq("business_id", ctx.businessId)
      .eq("connection_id", id)
      .eq("id", runId)
      .maybeSingle(),
  );
  if (!r) throw new BridgeError("Shop run not found for this connection.", 404);
}
export async function approveShopImport(
  ctx: BridgeContext,
  id: string,
  runId: string,
  hash: string,
) {
  await scopedRun(ctx, id, runId);
  const result = await db().rpc("bridge_approve_shop", {
    p_business: ctx.businessId,
    p_run: runId,
    p_actor: ctx.userId,
    p_report_hash: hash,
  });
  if (result.error?.message?.includes("shop_history_preview_changed"))
    throw new BridgeError(
      "An overlapping import changed the duplicate count. Scan this range again before importing.",
      409,
    );
  if (result.error)
    throw new BridgeError(
      "The complete shop snapshot must pass reconciliation and owner review first.",
      409,
    );
  return result.data;
}

export async function importShopMaster(
  ctx: BridgeContext,
  id: string,
  p: Record<string, unknown>,
) {
  await scopedRun(ctx, id, String(p.runId || ""));
  if (p.confirm !== true)
    throw new BridgeError("Confirm the reviewed master identity.");
  const r = await db().rpc("bridge_import_shop_master", {
    p_business: ctx.businessId,
    p_run: p.runId,
    p_actor: ctx.userId,
    p_dataset: p.dataset,
    p_source: p.sourceId,
    p_kind: p.kind,
    p_target: p.target || null,
    p_entity: p.entity,
  });
  if (r.error)
    throw new BridgeError(
      /similar_master/.test(r.error.message)
        ? "A similar master exists. Find and verify the existing record before linking."
        : "Master import requires an approved snapshot and a verified identity in this business.",
      409,
    );
  return { id: r.data };
}
