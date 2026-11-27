/**
 * Host-side LocalConnectorClient for Tally research reads through a paired Bridge device.
 *
 * Boundary (INT-RESEARCH-04, coordinated with the foundation owner):
 *  - Accepts only three read task kinds. Each is a structured query, never XML, never a Bridge operation name.
 *  - Builds the request with the existing Bridge shop-import builder (`shopPlan` → `get_shop_data`, TALLYREQUEST Export,
 *    parameterized MasterID windows, GUID-resolved parents, company-GUID filter). No arbitrary XML can be submitted.
 *  - Fences every task to one operational business, one Bridge device and one Tally company GUID before it is queued;
 *    the device additionally re-verifies the company GUID before sending any request to Tally.
 *  - Parses replies with the existing bounded parser (2 MB, no DTD/entities, ≤10k objects, range and type checks).
 *  - Talks to Bridge only through a BridgeReadChannel. The research worker never writes operational Bridge tables;
 *    the production channel is a Bridge-owned read-only API (see docs/integrations/research/tally-zoho/04-tally-bridge-design.md).
 */
import { createHash } from "node:crypto";
import { parseShopReply, shopDatasets, shopPlan, validateShopPage, type ShopDataset, type ShopQuery } from "@/lib/bridge/erp/tally-shop";
import type { ConnectorPlan } from "@/lib/bridge/erp/connector";
import type { ErpConnectionRow } from "@/lib/bridge/types";
import type { LocalConnectorClient } from "../contract";
import type { JsonValue } from "../json";

export const TALLY_RESEARCH_TASKS = ["tally.company_info", "tally.read_summary", "tally.read_collection"] as const;
export type TallyResearchTask = (typeof TALLY_RESEARCH_TASKS)[number];
export const MAX_WINDOW = 500;
const GUID = /^[A-Za-z0-9-]{1,100}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** What Bridge reports about the ERP connection a research connection points at. */
export interface BridgeConnectionFacts {
  businessId: string;
  provider: string;
  deviceId: string | null;
  company: string;
  companyGuid: string;
  status: string;
  host?: string;
  port?: number;
}

/**
 * The only path to a Bridge device. Production implementation is Bridge-owned (not in this branch):
 * it must enqueue the given read-only plan for exactly that device with the idempotency key, and return the raw reply.
 */
export interface BridgeReadChannel {
  describeConnection(erpConnectionId: string): Promise<BridgeConnectionFacts | null>;
  enqueueRead(input: { erpConnectionId: string; deviceId: string; idempotencyKey: string; plan: ConnectorPlan }): Promise<{ jobId: string }>;
  jobStatus(jobId: string): Promise<{ state: "queued" | "running" | "done" | "failed"; xml?: string; errorCode?: string; error?: string } | null>;
}

/** Supplied by the research host from the tenant record, never by the adapter. */
export interface TallyHostScope { operationalBusinessId: string }

type Ref = { erpConnectionId: string; deviceId: string; companyGuid: string };
type Query = Ref & { kind: TallyResearchTask; dataset: ShopDataset; from: number; to: number; asOf: string; parent?: string; parentId?: string };

function parseTask(kind: string, payload: JsonValue): Query {
  if (!TALLY_RESEARCH_TASKS.includes(kind as TallyResearchTask)) throw new Error(`task kind "${kind}" is not a Tally research read`);
  const p = (payload ?? {}) as Record<string, unknown>;
  const allowed = new Set(["dataset", "from", "to", "asOf", "parent", "parentId", "erpConnectionId", "deviceId", "companyGuid"]);
  for (const k of Object.keys(p)) if (!allowed.has(k)) throw new Error(`unexpected task field ${k}`);
  const ref: Ref = { erpConnectionId: String(p.erpConnectionId ?? ""), deviceId: String(p.deviceId ?? ""), companyGuid: String(p.companyGuid ?? "") };
  if (!/^[A-Za-z0-9-]{1,100}$/.test(ref.erpConnectionId) || !/^[A-Za-z0-9-]{1,100}$/.test(ref.deviceId) || !GUID.test(ref.companyGuid)) throw new Error("task must name the Bridge connection, device and company GUID");
  const asOf = String(p.asOf ?? "");
  if (!DATE.test(asOf)) throw new Error("asOf must be YYYY-MM-DD");
  if (kind === "tally.company_info") return { ...ref, kind, dataset: "company", from: 0, to: 0, asOf };
  const dataset = String(p.dataset ?? "") as ShopDataset;
  if (!Object.hasOwn(shopDatasets, dataset)) throw new Error(`unknown Tally dataset ${dataset}`);
  const from = Number(p.from ?? 0), to = Number(p.to ?? 0);
  if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to) || from < 0 || to < from) throw new Error("invalid MasterID window");
  const parented = dataset === "bills" || dataset === "batches";
  // Flat collections are read in bounded MasterID windows; parent-scoped children (bills, batches) are read per parent GUID.
  if (kind === "tally.read_collection" && !parented && (to === 0 || to - from > MAX_WINDOW)) throw new Error(`collection windows must be 1..${MAX_WINDOW} MasterIDs`);
  if (parented && (kind !== "tally.read_collection" || from !== 0 || to !== 0)) throw new Error("bills and batches are read whole per parent");
  if (parented && (typeof p.parentId !== "string" || !GUID.test(p.parentId) || typeof p.parent !== "string" || !p.parent || p.parent.length > 500)) throw new Error("bills and batches need a parent GUID");
  if (!parented && (p.parentId !== undefined || p.parent !== undefined)) throw new Error("this dataset has no parent");
  return { ...ref, kind: kind as TallyResearchTask, dataset, from, to, asOf, ...(parented ? { parent: String(p.parent), parentId: String(p.parentId) } : {}) };
}

const shopQuery = (q: Query): ShopQuery => ({
  dataset: q.dataset, mode: q.kind === "tally.read_summary" ? "summary" : "page", from: q.from, to: q.kind === "tally.company_info" ? 0 : q.to, asOf: q.asOf,
  ...(q.parentId ? { parent: q.parent, parentId: q.parentId } : {}),
});

/** Bridge job ids are opaque; the client keeps the validated query with the job so replies are checked against what was asked. */
const encodeTask = (jobId: string, q: Query) => `${jobId}.${Buffer.from(JSON.stringify(q)).toString("base64url")}`;
function decodeTask(taskId: string): { jobId: string; q: Query } {
  const i = taskId.lastIndexOf(".");
  if (i < 1) throw new Error("unknown task");
  const { kind, ...rest } = JSON.parse(Buffer.from(taskId.slice(i + 1), "base64url").toString()) as Query;
  return { jobId: taskId.slice(0, i), q: { ...parseTask(kind, rest as unknown as JsonValue), kind } };
}

export function createTallyBridgeResearchClient(channel: BridgeReadChannel, scope: TallyHostScope): LocalConnectorClient {
  if (!scope.operationalBusinessId) throw new Error("the research tenant is not linked to an operational business");

  /** Identity fence: business (from the host), provider, device, company GUID, live status. Checked for every task. */
  async function fence(ref: Ref): Promise<ErpConnectionRow> {
    const f = await channel.describeConnection(ref.erpConnectionId);
    if (!f) throw Object.assign(new Error("Bridge connection not found"), { code: "scope_mismatch" });
    const problems = [
      f.businessId !== scope.operationalBusinessId && "business",
      f.provider !== "tally" && "provider",
      f.deviceId !== ref.deviceId && "device",
      f.companyGuid !== ref.companyGuid && "company GUID",
      f.status !== "connected" && "connection status",
    ].filter(Boolean);
    if (problems.length) throw Object.assign(new Error(`Tally scope mismatch: ${problems.join(", ")}`), { code: "scope_mismatch" });
    return {
      id: ref.erpConnectionId, business_id: f.businessId, provider: "tally", display_name: f.company, is_primary: false, status: "connected" as ErpConnectionRow["status"],
      connection_mode: "bridge_local_http" as ErpConnectionRow["connection_mode"], device_id: f.deviceId,
      config: { company: f.company, companyGuid: f.companyGuid, expectedCompanyGuid: ref.companyGuid, host: f.host ?? "127.0.0.1", port: f.port ?? 9000 },
      secret_ciphertext: null, last_sync_at: null, last_health_at: null, last_error_code: null, last_error_message: null, created_by: null, disconnected_at: null, created_at: "", updated_at: "",
    };
  }

  return {
    async submit(task) {
      const q = parseTask(task.kind, task.payload);
      const ref: Ref = { erpConnectionId: q.erpConnectionId, deviceId: q.deviceId, companyGuid: q.companyGuid };
      const row = await fence(ref);
      const plan = shopPlan(row, shopQuery(q));
      const instr = plan.instruction as Record<string, unknown>;
      // Defence in depth: only the Export collection builder can reach the device.
      if (plan.operation !== "get_shop_data" || plan.direction !== "pull" || !plan.idempotent || instr.expectedCompanyGuid !== ref.companyGuid
        || !/^<ENVELOPE><HEADER><VERSION>1<\/VERSION><TALLYREQUEST>Export<\/TALLYREQUEST><TYPE>Collection<\/TYPE>/.test(String(instr.body))) throw new Error("refused: not a read-only Tally collection export");
      const key = createHash("sha256").update(`${ref.erpConnectionId}|${task.idempotencyKey}|${JSON.stringify(q)}`).digest("hex");
      const { jobId } = await channel.enqueueRead({ erpConnectionId: ref.erpConnectionId, deviceId: ref.deviceId, idempotencyKey: key, plan });
      return { taskId: encodeTask(jobId, q) };
    },
    async status(taskId): Promise<{ state: "queued" | "running" | "done" | "failed"; result?: JsonValue; error?: string }> {
      const { jobId, q } = decodeTask(taskId);
      const ref: Ref = { erpConnectionId: q.erpConnectionId, deviceId: q.deviceId, companyGuid: q.companyGuid };
      const s = await channel.jobStatus(jobId);
      if (!s) return { state: "failed", error: "unknown_task: Bridge has no such job" };
      if (s.state !== "done") return s.state === "failed" ? { state: "failed", error: `${s.errorCode ?? "failed"}: ${s.error ?? ""}`.slice(0, 300) } : { state: s.state };
      try {
        const reply = parseShopReply(s.xml ?? "");
        if (q.kind === "tally.read_summary") {
          const summary = validateShopPage(shopQuery(q), reply) as unknown as { count: number; maxId: number; versionTotal: string };
          return { state: "done", result: { count: summary.count, maxId: summary.maxId, versionTotal: summary.versionTotal } as JsonValue };
        }
        const rows = validateShopPage(shopQuery(q), reply) as Array<{ sourceId: string; version: string; masterId: number; name: string; data: Record<string, unknown> }>;
        if (q.kind === "tally.company_info") {
          const c = rows.find((r) => r.data.GUID === ref.companyGuid || r.sourceId === ref.companyGuid);
          if (rows.length !== 1 || !c) return { state: "failed", error: "company_mismatch: Tally returned a different or ambiguous company" };
          return { state: "done", result: { guid: c.sourceId, name: c.name, data: c.data as JsonValue } as JsonValue };
        }
        return { state: "done", result: { objects: rows.map((r) => ({ id: r.sourceId, masterId: r.masterId, alterId: r.version, name: r.name, data: r.data })) as unknown as JsonValue } };
      } catch (e) {
        const msg = (e as Error).message;
        const code = /oversized|exceeds/i.test(msg) ? "oversized" : /malformed|incomplete|Unsafe/i.test(msg) ? "malformed" : "invalid_reply";
        return { state: "failed", error: `${code}: ${msg}`.slice(0, 300) };
      }
    },
  };
}
