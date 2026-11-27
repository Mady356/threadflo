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
 *    the production channel is a Bridge-owned read-only API.
 */
import { createHash } from "node:crypto";
import { parseShopReply, validateShopPage } from "@/lib/bridge/erp/tally-shop";
import { parseTallyReadTask, tallyTaskPayload, type TallyReadRef, type TallyReadTask } from "@/lib/bridge/erp/tally-research-task";
import type { LocalConnectorClient } from "../contract";
import type { JsonValue } from "../json";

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

/** Bridge owns authorization, queue state and XML construction. Only structured tasks cross this boundary. */
export interface BridgeReadChannel {
  describeConnection(ref: TallyReadRef): Promise<BridgeConnectionFacts | null>;
  enqueueRead(input: { kind: string; payload: ReturnType<typeof tallyTaskPayload>; idempotencyKey: string }): Promise<{ jobId: string }>;
  jobStatus(jobId: string, task: TallyReadTask): Promise<{ state: "queued" | "running" | "done" | "failed"; xml?: string; errorCode?: string; error?: string } | null>;
}

export interface TallyHostScope { operationalBusinessId: string }

export function createTallyBridgeResearchClient(channel: BridgeReadChannel, scope: TallyHostScope): LocalConnectorClient {
  if (!scope.operationalBusinessId) throw new Error("the research tenant is not linked to an operational business");

  /** Identity fence: business (from the host), provider, device, company GUID, live status. Checked for every task. */
  async function fence(ref: TallyReadRef) {
    const f = await channel.describeConnection(ref);
    if (!f) throw Object.assign(new Error("Bridge connection not found"), { code: "scope_mismatch" });
    const problems = [
      f.businessId !== scope.operationalBusinessId && "business",
      f.provider !== "tally" && "provider",
      f.deviceId !== ref.deviceId && "device",
      f.companyGuid !== ref.companyGuid && "company GUID",
      f.status !== "connected" && "connection status",
    ].filter(Boolean);
    if (problems.length) throw Object.assign(new Error(`Tally scope mismatch: ${problems.join(", ")}`), { code: "scope_mismatch" });
  }

  return {
    async submit(task) {
      const q = parseTallyReadTask(task.kind, task.payload);
      await fence(q.ref);
      const payload = tallyTaskPayload(q);
      const key = createHash("sha256").update(JSON.stringify([task.idempotencyKey, q])).digest("hex");
      const { jobId } = await channel.enqueueRead({ kind: q.kind, idempotencyKey: key, payload });
      return { taskId: `${jobId}.${Buffer.from(JSON.stringify({ kind: q.kind, payload })).toString("base64url")}` };
    },
    async status(taskId): Promise<{ state: "queued" | "running" | "done" | "failed"; result?: JsonValue; error?: string }> {
      const split = taskId.lastIndexOf(".");
      if (split < 1 || taskId.length > 4096) throw new Error("unknown task");
      const { kind, payload } = JSON.parse(Buffer.from(taskId.slice(split + 1), "base64url").toString());
      const q = parseTallyReadTask(kind, payload);
      const ref = q.ref;
      try { await fence(ref); }
      catch (error) {
        if ((error as { code?: string }).code === "scope_mismatch") return { state: "failed", error: "scope_mismatch: Bridge task no longer belongs to this research scope" };
        throw error;
      }
      const s = await channel.jobStatus(taskId.slice(0, split), q);
      if (!s) return { state: "failed", error: "unknown_task: Bridge has no such job" };
      if (s.state !== "done") return s.state === "failed" ? { state: "failed", error: `${s.errorCode ?? "failed"}: ${s.error ?? ""}`.slice(0, 300) } : { state: s.state };
      try {
        const reply = parseShopReply(s.xml ?? "");
        if (q.kind === "tally.read_summary") {
          const summary = validateShopPage(q.query, reply) as unknown as { count: number; maxId: number; versionTotal: string };
          return { state: "done", result: { count: summary.count, maxId: summary.maxId, versionTotal: summary.versionTotal } as JsonValue };
        }
        const rows = validateShopPage(q.query, reply) as Array<{ sourceId: string; version: string; masterId: number; name: string; data: Record<string, unknown> }>;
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
