import { createHash } from "node:crypto";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { researchPool, withActor, type Db } from "@/lib/research/db";
import { liveStatus } from "@/lib/research/gate";
import { parseShopReply } from "./erp/tally-shop";
import { buildTallyResearchExport, parseTallyReadRef, parseTallyReadTask, tallyTaskPayload } from "./erp/tally-research-task";

const UUID = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
const TOKEN = /^[A-Za-z0-9_-]{43}$/;
const HASH = /^[a-f0-9]{64}$/;
const MAX_XML = 2 * 1024 * 1024;
const failureCodes = new Set(["device_offline", "tally_unavailable", "tally_company_mismatch", "oversized", "malformed", "invalid_reply"]);

class ChannelError extends Error {
  constructor(readonly code: string, readonly status: number) { super(code); }
}
const denied = () => new ChannelError("scope_mismatch", 403);

type Grant = {
  tenantId: string;
  researcherId: string;
  requesterId?: string;
  businessId: string;
  erpConnectionId: string;
  deviceId: string;
  company: string;
  companyGuid: string;
};
type Device = { id: string; business_id: string; token_version: number };
type Rpc = (action: string, input: Record<string, unknown>) => Promise<unknown>;

function approvalReference() {
  const policy = liveStatus();
  if (process.env.BRIDGE_TALLY_RESEARCH_ENABLED !== "1" || !policy.live || !policy.reference ||
    !(process.env.RESEARCH_LIVE_PROVIDERS ?? "").split(",").some((provider) => provider.trim() === "tally.bridge"))
    throw new ChannelError("disabled", 404);
  return policy.reference;
}

export async function checkTallyResearchGrant(db: Db, grant: Grant, reference: string) {
  const canImport = (actor: string) => withActor(db, actor, async (tx) => Boolean((await tx.query(
    `select 1 from research.tenants
      where id = $1 and operational_business_id = $2
        and (retention_until is null or retention_until >= current_date)
        and research.can(id, 'import')
        and exists (select 1 from research.store_meta where key = 'live_authorization' and value = $3)`,
    [grant.tenantId, grant.businessId, reference],
  )).rowCount));
  return (await canImport(grant.researcherId)) && (
    !grant.requesterId || grant.requesterId === grant.researcherId || await canImport(grant.requesterId)
  );
}

const liveGrant = async (grant: Grant, reference: string) => checkTallyResearchGrant(await researchPool(), grant, reference);

const callDatabase: Rpc = async (action, input) => {
  const { data, error } = await createSupabaseAdminClient().rpc("bridge_tally_research_rpc", { p_action: action, p_input: input });
  if (error) throw new ChannelError("bridge_research_unavailable", 503);
  return data;
};

function readId(value: unknown) {
  if (typeof value !== "string" || !UUID.test(value)) throw new ChannelError("invalid_request", 400);
  return value;
}

function parse<T>(fn: () => T) {
  try { return fn(); } catch { throw new ChannelError("invalid_request", 400); }
}

export function createTallyResearchService({
  rpc = callDatabase, checkGrant = liveGrant, reference = approvalReference,
}: { rpc?: Rpc; checkGrant?: typeof liveGrant; reference?: () => string } = {}) {
  async function grantFor(input: Record<string, unknown>) {
    const grant = await rpc("describe", input) as Grant | null;
    if (!grant || !(await checkGrant({ ...grant, requesterId: String(input.actorId) }, String(input.approvalReference)))) throw denied();
    return grant;
  }

  return {
    async worker(authorization: string | null, body: Record<string, unknown>) {
      const approval = reference();
      const token = authorization?.startsWith("Bearer ") ? authorization.slice(7) : "";
      if (!TOKEN.test(token)) throw new ChannelError("unauthorized", 401);
      const { action } = body;
      if (action !== "describe" && action !== "submit" && action !== "status") throw new ChannelError("invalid_request", 400);
      const ref = parse(() => parseTallyReadRef(body.ref));
      readId(ref.erpConnectionId); readId(ref.deviceId);
      const input = {
        ...ref, tenantId: readId(body.tenantId), businessId: readId(body.businessId), actorId: readId(body.actorId),
        approvalReference: approval, tokenHash: createHash("sha256").update(token).digest("hex"),
      };
      const task = action !== "describe" ? parse(() => parseTallyReadTask(body.kind, body.payload)) : null;
      if (task && (task.ref.erpConnectionId !== ref.erpConnectionId || task.ref.deviceId !== ref.deviceId || task.ref.companyGuid !== ref.companyGuid))
        throw new ChannelError("invalid_request", 400);
      const taskInput = task ? { kind: task.kind, payload: tallyTaskPayload(task) } : {};
      const grant = await grantFor(input);
      if (action === "describe") return { businessId: grant.businessId, deviceId: grant.deviceId, company: grant.company, companyGuid: grant.companyGuid, provider: "tally", status: "connected" };
      if (action === "status") {
        const result = await rpc(action, { ...input, ...taskInput, jobId: readId(body.jobId) });
        if (result && typeof result === "object" && "xml" in result && typeof result.xml === "string") {
          const { xml, ...fields } = result;
          return { ...fields, encodedXml: Buffer.from(xml).toString("base64") };
        }
        return result;
      }
      if (typeof body.idempotencyKey !== "string" || !HASH.test(body.idempotencyKey)) throw new ChannelError("invalid_request", 400);
      const result = await rpc(action, { ...input, ...taskInput, idempotencyKey: body.idempotencyKey });
      if (!result) throw denied();
      if (typeof result === "object" && "queueFull" in result) throw new ChannelError("queue_full", 429);
      return result;
    },

    async device(device: Device, body: Record<string, unknown>) {
      const approval = reference();
      const input = { businessId: device.business_id, deviceId: device.id, tokenVersion: device.token_version, approvalReference: approval };
      const { action } = body;
      if (action === "poll") return { task: await rpc("poll", input) };
      if (action !== "authorize" && action !== "complete") throw new ChannelError("invalid_request", 400);
      const claim = { ...input, jobId: readId(body.jobId), lease: readId(body.lease) };
      if (action === "authorize") {
        const row = await rpc(action, claim) as (Grant & { kind: unknown; payload: unknown }) | null;
        if (!row || !(await checkGrant(row, approval))) throw denied();
        const task = parse(() => parseTallyReadTask(row.kind, row.payload));
        if (task.ref.erpConnectionId !== row.erpConnectionId || task.ref.deviceId !== device.id || task.ref.companyGuid !== row.companyGuid) throw denied();
        return { connectionId: row.erpConnectionId, company: row.company, companyGuid: row.companyGuid, xml: buildTallyResearchExport(task, row.company) };
      }

      const grant = await rpc("inspect", claim) as Grant | null;
      if (!grant || !(await checkGrant(grant, approval))) throw denied();
      let xml: string | undefined;
      let errorCode: unknown = body.errorCode;
      if (typeof body.encodedXml === "string" && body.errorCode === undefined && body.encodedXml.length <= Math.ceil(MAX_XML / 3) * 4) {
        const bytes = Buffer.from(body.encodedXml, "base64");
        try {
          if (!bytes.length || bytes.length > MAX_XML || bytes.toString("base64") !== body.encodedXml) throw new Error("invalid encoding");
          xml = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
          parseShopReply(xml);
        } catch { xml = undefined; errorCode = "malformed"; }
      }
      if (xml === undefined && (typeof errorCode !== "string" || !failureCodes.has(errorCode))) throw new ChannelError("invalid_request", 400);
      const result = await rpc(action, { ...claim, xml, errorCode });
      if (!result) throw denied();
      return result;
    },
  };
}

const service = createTallyResearchService();
const json = (data: unknown, status = 200) => Response.json(data, { status, headers: { "cache-control": "no-store" } });

export function tallyResearchRoute(type: "device" | "worker", authenticate?: (value: string | null) => Promise<Device>) {
  return async (request: Request) => {
    try {
      approvalReference();
      const authorization = request.headers.get("authorization");
      const device = type === "device" && authenticate ? await authenticate(authorization) : null;
      if (type === "device" && !device) throw denied();
      const limit = type === "device" ? 2_800_000 : 8192;
      const stream = request.body?.getReader();
      if (!stream) throw new ChannelError("invalid_request", 400);
      const chunks: Uint8Array[] = [];
      let size = 0;
      while (true) {
        const part = await stream.read();
        if (part.done) break;
        size += part.value.length;
        if (size > limit) {
          await stream.cancel();
          throw new ChannelError("request_too_large", 413);
        }
        chunks.push(part.value);
      }
      const body: unknown = parse(() => JSON.parse(Buffer.concat(chunks).toString("utf8")));
      if (!body || typeof body !== "object" || Array.isArray(body)) throw new ChannelError("invalid_request", 400);
      return json(await (device ? service.device(device, body as Record<string, unknown>) : service.worker(authorization, body as Record<string, unknown>)));
    } catch (error) {
      if (error instanceof ChannelError) return json({ code: error.code }, error.status);
      if (typeof error === "object" && error && "status" in error && error.status === 401) return json({ code: "unauthorized" }, 401);
      return json({ code: "bridge_research_unavailable" }, 503);
    }
  };
}
