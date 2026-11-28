/**
 * TallyPrime research adapter (INT-RESEARCH-04). Read-only, asynchronous, through a paired Bridge device.
 *
 * The adapter never builds XML and never reaches a device itself. It submits structured read tasks to ctx.local,
 * which the research host backs with lib/research/hosts/tally-bridge-client.ts (business/device/company fencing,
 * the existing Bridge Export-only collection builder and the bounded reply parser).
 *
 * Collection of a flat dataset:
 *   1. read_summary   → native count, highest MasterID, sum of AlterIDs (the "before" fingerprint)
 *   2. read_collection over MasterID windows (≤ pageSize; halved on an oversized reply)
 *   3. read_summary   → "after" fingerprint. Any difference means the source changed during the scan:
 *                       sourceChanged marks the run incomplete, preserving the previous complete evidence set.
 * Parent-scoped datasets (bills per ledger, batches per item) are read whole per parent GUID.
 */
import {
  AuthorizationRequired, InvalidProviderResponse, RESEARCH_CONTRACT_VERSION, TransientProviderError,
  type AdapterContext, type DatasetDescriptor, type PageRequest, type PageResult, type ResearchAdapter, type SourceRecordInput,
} from "../contract";
import type { JsonValue } from "../json";

const READ = "tally.read_collection", SUMMARY = "tally.read_summary", INFO = "tally.company_info";
class TallySourceChanged extends Error {}
const SCOPE_ERRORS = /^(scope_mismatch|company_mismatch|tally_company_mismatch)/;

type Flat = { key: string; label: string; objectType: string; note?: string; sensitive?: string[] };
const FLAT: Flat[] = [
  { key: "company", label: "Company, GST registrations and books period", objectType: "company" },
  { key: "groups", label: "Ledger groups", objectType: "group" },
  { key: "ledgers", label: "Ledgers (parties, banks, expenses) with opening/closing balances", objectType: "ledger" },
  { key: "items", label: "Stock items: units, HSN/GST, price/cost lists, opening/closing stock and value", objectType: "stock_item" },
  { key: "godowns", label: "Godowns (stock locations, including job-worker locations)", objectType: "godown" },
  { key: "units", label: "Units and conversions", objectType: "unit" },
  { key: "stock_groups", label: "Stock groups", objectType: "stock_group" },
  { key: "stock_categories", label: "Stock categories", objectType: "stock_category" },
  { key: "voucher_types", label: "Voucher types (including custom types)", objectType: "voucher_type" },
  { key: "cost_centres", label: "Cost centres", objectType: "cost_centre" },
  { key: "vouchers", label: "Vouchers with full native ledger, inventory, batch, bill and cost-centre allocations", objectType: "voucher" },
];
const PARENTED = { bills: { parent: "ledgers", objectType: "bill", label: "Bill-wise outstanding per party ledger" }, batches: { parent: "items", objectType: "batch", label: "Batch and godown balances per stock item" } } as const;

const descriptor = (key: string, label: string, objectType: string, parented: boolean): DatasetDescriptor => ({
  key, label, objectTypes: [objectType],
  identity: parented
    ? { field: "<parent GUID>:<native GUID or MasterID>", semantics: "child identity is scoped by the parent's GUID, so equal names under different parents never collide", scope: "parent" }
    : { field: "GUID", semantics: "Tally GUID, stable across edits and renames within the company; MasterID is the native sequence used for windows", scope: "account" },
  pagination: { kind: "async_task", maxPageSize: parented ? 100 : 500, reportsTotal: !parented },
  history: { available: true, note: "objects in the loaded company as of the requested date; split or archived companies need their own connection" },
  incremental: { supported: false, note: "AlterID-window incremental reads are not available in the shared Bridge builder; full scans are compared by version instead" },
  deletion: { semantics: "invisible", note: "deleted Tally objects disappear; absence is never treated as deletion. Cancelled vouchers remain with ISCANCELLED=Yes" },
  listCompleteness: "detail",
  consistency: "none",
});

type Cur =
  | { p: "start"; task?: string; w: number }
  | { p: "win"; task?: string; from: number; w: number; start: Summary }
  | { p: "end"; task?: string; start: Summary }
  | { p: "parents"; task?: string; pFrom: number; pMax?: number; queue: Array<{ id: string; name: string }>; child?: { id: string; name: string }; ctask?: string };
type Summary = { count: number; maxId: number; versionTotal: string };

const today = () => new Date().toISOString().slice(0, 10);
const ref = (ctx: AdapterContext) => ({ erpConnectionId: ctx.credentials.erp_connection_id, deviceId: ctx.credentials.device_id, companyGuid: ctx.credentials.company_guid, asOf: ctx.credentials.as_of || today() });
const pending = (cursor: Cur, reason: string): PageResult => ({ records: [], nextCursor: cursor as unknown as JsonValue, pending: { retryAfterMs: 1000, reason } });

function local(ctx: AdapterContext) {
  if (!ctx.local) throw new AuthorizationRequired("no Bridge device is available to this research worker");
  return ctx.local;
}

async function submit(ctx: AdapterContext, kind: string, key: string, payload: Record<string, JsonValue>) {
  try {
    return (await local(ctx).submit({ kind, idempotencyKey: key, payload: { ...ref(ctx), ...payload } })).taskId;
  } catch (e) {
    if ((e as { code?: string }).code === "scope_mismatch") throw new AuthorizationRequired((e as Error).message);
    if (e instanceof Error && !("status" in e)) throw new InvalidProviderResponse(`Bridge host refused the read task: ${e.message}`);
    throw e;
  }
}

/** Returns the result, null while running, or throws a contract error. "oversized" is returned for window splitting. */
async function poll(ctx: AdapterContext, task: string): Promise<{ result: any } | null | "oversized"> {
  const s = await local(ctx).status(task);
  if (s.state === "queued" || s.state === "running") return null;
  if (s.state === "done") return { result: s.result };
  const err = s.error ?? "failed";
  if (SCOPE_ERRORS.test(err)) throw new AuthorizationRequired(`Tally identity check failed: ${err}`);
  if (err.startsWith("source_changed")) throw new TallySourceChanged("Tally company could not be verified after the read");
  if (err.startsWith("oversized")) return "oversized";
  if (/^(malformed|invalid_reply)/.test(err)) throw new InvalidProviderResponse(`Tally reply rejected: ${err}`);
  throw new TransientProviderError(`Bridge task failed: ${err}`);
}

function toRecord(dataset: string, objectType: string, o: any, parentId?: string): SourceRecordInput {
  const data = o.data ?? {};
  const cancelled = dataset === "vouchers" && String(data.ISCANCELLED ?? "").trim() === "Yes";
  return {
    objectType,
    externalId: parentId ? `${parentId}:${String(o.id).replace(`${parentId}:`, "")}` : String(o.id),
    payload: data as JsonValue,
    completeness: "detail",
    state: cancelled ? "cancelled" : "present",
    sourceVersion: o.alterId ? String(o.alterId) : undefined,
    provenance: { masterId: o.masterId ?? null, alterId: o.alterId ?? null, ...(parentId ? { parentGuid: parentId } : {}) },
  };
}

async function flatPage(ctx: AdapterContext, req: PageRequest, f: Flat): Promise<PageResult> {
  const c = (req.cursor ?? { p: "start", w: Math.min(req.pageSize, 500) }) as Cur;
  const key = (suffix: string) => `${req.positionKey}:${f.key}:${suffix}`;
  if (c.p === "start") {
    if (!c.task) return pending({ ...c, task: await submit(ctx, SUMMARY, key("start"), { dataset: f.key, from: 0, to: 0 }) }, "counting source objects");
    const r = await poll(ctx, c.task);
    if (r === null) return pending(c, "counting source objects");
    if (r === "oversized") throw new InvalidProviderResponse("summary reply oversized");
    const start = r.result as Summary;
    if (start.maxId === 0) return { records: [], nextCursor: { p: "end", start } as unknown as JsonValue, expectedTotal: start.count };
    const w = c.w;
    return pending({ p: "win", from: 0, w, start, task: await submit(ctx, READ, key(`0-${w}`), { dataset: f.key, from: 0, to: w }) }, "reading first window");
  }
  if (c.p === "win") {
    if (!c.task) return pending({ ...c, task: await submit(ctx, READ, key(`${c.from}-${c.from + c.w}`), { dataset: f.key, from: c.from, to: c.from + c.w }) }, "reading window");
    const r = await poll(ctx, c.task);
    if (r === null) return pending(c, `reading MasterIDs ${c.from + 1}–${c.from + c.w}`);
    if (r === "oversized") {
      if (c.w <= 1) throw new InvalidProviderResponse(`a single Tally object after MasterID ${c.from} exceeds the reply limit`);
      const w = Math.max(1, Math.floor(c.w / 2));
      return pending({ ...c, w, task: await submit(ctx, READ, key(`${c.from}-${c.from + w}`), { dataset: f.key, from: c.from, to: c.from + w }) }, `reply too large; window reduced to ${w}`);
    }
    const objects = (r.result as { objects: any[] }).objects;
    const records = objects.map((o) => toRecord(f.key, f.objectType, o));
    const to = c.from + c.w;
    const next: Cur = to >= c.start.maxId ? { p: "end", start: c.start } : { p: "win", from: to, w: c.w, start: c.start };
    return { records, nextCursor: next as unknown as JsonValue, expectedTotal: c.start.count };
  }
  if (c.p === "end") {
    if (!c.task) return pending({ ...c, task: await submit(ctx, SUMMARY, key("end"), { dataset: f.key, from: 0, to: 0 }) }, "verifying source did not change");
    const r = await poll(ctx, c.task);
    if (r === null) return pending(c, "verifying source did not change");
    if (r === "oversized") throw new InvalidProviderResponse("summary reply oversized");
    const end = r.result as Summary;
    const changed = end.count !== c.start.count || end.maxId !== c.start.maxId || end.versionTotal !== c.start.versionTotal;
    return { records: [], nextCursor: null, expectedTotal: c.start.count,
      ...(changed ? { sourceChanged: { reason: "Tally count, MasterID or AlterID fingerprint changed during this scan" } } : {}) };
  }
  throw new InvalidProviderResponse("unknown Tally cursor state");
}

async function parentedPage(ctx: AdapterContext, req: PageRequest, dataset: keyof typeof PARENTED): Promise<PageResult> {
  const spec = PARENTED[dataset];
  const c = (req.cursor ?? { p: "parents", pFrom: 0, queue: [] }) as Extract<Cur, { p: "parents" }>;
  const key = (s: string) => `${req.positionKey}:${dataset}:${s}`;
  // Work on the current parent's children.
  if (c.child) {
    if (!c.ctask) return pending({ ...c, ctask: await submit(ctx, READ, key(`child-${c.child.id}`), { dataset, from: 0, to: 0, parent: c.child.name, parentId: c.child.id }) }, `reading ${dataset} of one parent`);
    const r = await poll(ctx, c.ctask);
    if (r === null) return pending(c, `reading ${dataset} of one parent`);
    if (r === "oversized") throw new InvalidProviderResponse(`${dataset} of parent ${c.child.id} exceed the reply limit`);
    const records = (r.result as { objects: any[] }).objects.map((o) => toRecord(dataset, spec.objectType, o, c.child!.id));
    const rest = c.queue;
    const more = rest.length > 0 || c.pMax === undefined || c.pFrom < c.pMax;
    return { records, nextCursor: more ? ({ p: "parents", pFrom: c.pFrom, pMax: c.pMax, queue: rest } as unknown as JsonValue) : null };
  }
  if (c.queue.length) {
    const [child, ...queue] = c.queue;
    return parentedPage(ctx, { ...req, cursor: { ...c, child, queue, ctask: undefined } as unknown as JsonValue }, dataset);
  }
  // Load the next window of parents (GUID + name only are used).
  if (c.pMax === undefined) {
    if (!c.task) return pending({ ...c, task: await submit(ctx, SUMMARY, key("parents-summary"), { dataset: spec.parent, from: 0, to: 0 }) }, "counting parents");
    const r = await poll(ctx, c.task);
    if (r === null) return pending(c, "counting parents");
    if (r === "oversized") throw new InvalidProviderResponse("summary reply oversized");
    const pMax = (r.result as Summary).maxId;
    if (pMax === 0) return { records: [], nextCursor: null };
    return pending({ p: "parents", pFrom: 0, pMax, queue: [], task: await submit(ctx, READ, key("parents-0"), { dataset: spec.parent, from: 0, to: Math.min(100, pMax) }) }, "reading parents");
  }
  if (c.pFrom >= c.pMax) return { records: [], nextCursor: null };
  if (!c.task) return pending({ ...c, task: await submit(ctx, READ, key(`parents-${c.pFrom}`), { dataset: spec.parent, from: c.pFrom, to: Math.min(c.pFrom + 100, c.pMax) }) }, "reading parents");
  const r = await poll(ctx, c.task);
  if (r === null) return pending(c, "reading parents");
  if (r === "oversized") throw new InvalidProviderResponse("parent window oversized");
  const parents = (r.result as { objects: any[] }).objects.map((o) => ({ id: String(o.id), name: String(o.name) }));
  const next = { p: "parents" as const, pFrom: Math.min(c.pFrom + 100, c.pMax), pMax: c.pMax, queue: parents };
  return { records: [], nextCursor: next as unknown as JsonValue };
}

export const tallyResearch: ResearchAdapter = {
  manifest: {
    id: "tally.bridge",
    displayName: "TallyPrime via Threadflo Bridge",
    adapterVersion: "0.1.0",
    contractVersion: RESEARCH_CONTRACT_VERSION,
    synthetic: false,
    kind: "local_connector",
    auth: {
      method: "local_device", requiredPermissions: [], readOnlyCredentials: "yes",
      credentialFields: ["erp_connection_id", "device_id", "company_guid", "as_of"],
      notes: "No Tally secret is stored. The fields name an existing paired Bridge ERP connection, its device and the pinned company GUID; the host checks them against the research tenant's operational business on every task.",
    },
    endpoints: [],
    localTasks: [INFO, SUMMARY, READ],
    maxPendingMs: 30 * 60_000,
    rateLimit: { requestsPerSecond: 2, maxRetries: 3, baseBackoffMs: 2000 },
    capabilities: { oauth: false, fetchRecord: false, documents: false, health: false, revoke: false, discoverDatasets: false },
    datasets: [
      ...FLAT.map((f) => descriptor(f.key, f.label, f.objectType, false)),
      ...Object.entries(PARENTED).map(([k, v]) => descriptor(k, v.label, v.objectType, true)),
    ],
    sensitivePaths: [
      "ADDRESS", "ADDRESS.LIST", "LEDGERPHONE", "LEDGERMOBILE", "LEDGERCONTACT", "EMAIL", "PHONENUMBER", "INCOMETAXNUMBER",
      "PARTYGSTIN", "GSTREGISTRATIONNUMBER", "LEDGSTREGDETAILS.LIST", "GSTREGDETAILS.LIST", "BANKDETAILS", "IFSCODE", "BANKACCOUNTNUMBER", "ACCOUNTNUMBER",
      "PAYMENTFAVOURING", "BASICBUYERNAME", "BUYERADDRESS", "CONSIGNEEADDRESS", "BASICBUYERADDRESS.LIST",
    ],
    limitations: [
      "Requires a paired Bridge device with TallyPrime open and the company loaded; reads are asynchronous.",
      "No incremental (AlterID) reads, no native report exports (Trial Balance/Stock Summary report IDs unverified), no attachments: Tally does not store purchase documents.",
      "Deletions are invisible; only cancellation (ISCANCELLED) is source evidence.",
      "Fields not returned by the pinned FETCH lists (e.g. some UDFs) are absent, not empty.",
      "Production Bridge read channel is not implemented in this branch; only the synthetic channel is.",
    ],
  },

  async validate(ctx) {
    const c = ref(ctx);
    if (!c.erpConnectionId || !c.deviceId || !c.companyGuid) throw new AuthorizationRequired("erp_connection_id, device_id and company_guid are required");
    const task = await submit(ctx, INFO, `validate:${c.erpConnectionId}:${c.companyGuid}:${Date.now()}`, {});
    for (let i = 0; i < 60; i++) {
      const r = await poll(ctx, task);
      if (r && r !== "oversized") {
        const info = r.result as { guid: string; name: string; data: Record<string, unknown> };
        if (info.guid !== c.companyGuid) throw new AuthorizationRequired("loaded Tally company differs from the pinned company GUID");
        return { externalAccountId: info.guid, displayName: info.name, grantedPermissions: [], metadata: { booksFrom: (info.data?.BOOKSFROM as JsonValue) ?? null, erpConnectionId: c.erpConnectionId } };
      }
      if (r === "oversized") throw new InvalidProviderResponse("company reply oversized");
      await new Promise((res) => setTimeout(res, 250));
    }
    throw new TransientProviderError("Bridge device did not answer the company check in time");
  },

  async fetchPage(ctx, req) {
    if (req.mode !== "full") throw new InvalidProviderResponse("Tally research reads are full scans only");
    try {
      if (Object.hasOwn(PARENTED, req.dataset)) return await parentedPage(ctx, req, req.dataset as keyof typeof PARENTED);
      const dataset = FLAT.find((entry) => entry.key === req.dataset);
      if (!dataset) throw new InvalidProviderResponse(`unknown Tally dataset ${req.dataset}`);
      return await flatPage(ctx, req, dataset);
    } catch (error) {
      if (!(error instanceof TallySourceChanged)) throw error;
      return { records: [], nextCursor: null, sourceChanged: { reason: error.message } };
    }
  },
};
