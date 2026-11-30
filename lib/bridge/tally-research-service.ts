import { createHash } from "node:crypto";
import { liveStatus } from "@/lib/research/gate";
import { canonicalJson, type JsonValue } from "@/lib/research/json";
import { createDatabaseTallyVerifier, type TallyBridgeAuthority, type TallyResearchBinding } from "@/lib/research/hosts/tally-bridge-authority";
import { createResearchPool } from "@/lib/research/db";
import { verifyAccessToken } from "./security";
import { MAX_TALLY_XML_BYTES, scalarText } from "./erp/xml";
import { parseShopReply, validateShopPage } from "./erp/tally-shop";
import { parseTallyReadRef, parseTallyReadTask, tallyTaskPayload, type TallyReadTask } from "./erp/tally-research-task";
import { callTallyResearchQueue } from "./tally-research-db";

const UUID = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
const TOKEN = /^[A-Za-z0-9_-]{43}$/;
const HASH = /^[a-f0-9]{64}$/;
const failureCodes = new Set(["tally_unavailable", "tally_company_mismatch", "source_changed", "oversized", "malformed", "invalid_reply"]);
const hash = (bytes: Buffer | string) => createHash("sha256").update(bytes).digest("hex");

class ChannelError extends Error {
  constructor(readonly code: string, readonly status: number) { super(code); }
}
const denied = () => new ChannelError("scope_mismatch", 403);
const invalid = () => new ChannelError("invalid_request", 400);

type Device = { id: string; business_id: string; token_version: number };
type Rpc = (action: string, input: Record<string, unknown>) => Promise<any>;
type JobScope = {
  businessId: string; deviceId: string; erpConnectionId: string; company: string; companyGuid: string;
  binding: TallyResearchBinding; kind: unknown; payload: unknown;
};

function approvalReference() {
  const policy = liveStatus();
  if (process.env.BRIDGE_TALLY_RESEARCH_ENABLED !== "1" || !policy.live || !policy.reference ||
    !(process.env.RESEARCH_LIVE_PROVIDERS ?? "").split(",").some((provider) => provider.trim() === "tally.bridge"))
    throw new ChannelError("disabled", 404);
  return policy.reference;
}

function readId(value: unknown) {
  if (typeof value !== "string" || !UUID.test(value)) throw invalid();
  return value;
}

function parse<T>(fn: () => T) {
  try { return fn(); } catch { throw invalid(); }
}

function requireKeys(body: Record<string, unknown>, allowed: string[]) {
  if (Object.keys(body).some((key) => !allowed.includes(key))) throw invalid();
}

function validateResult(task: TallyReadTask, xml: string) {
  const reply = parseShopReply(xml);
  const result = validateShopPage(task.query, reply);
  if (!Array.isArray(result)) return;
  if (task.query.dataset === "company" && result.some((row) => row.sourceId !== task.ref.companyGuid)) throw invalid();
  if (task.kind === "tally.company_info" && result.length !== 1) throw invalid();
  for (const row of result) {
    if (task.query.to > 0 && row.masterId <= task.query.from) throw invalid();
    if (task.query.parentId) {
      // The request selects by stable GUID in Tally. Check any returned legacy name too.
      const parent = scalarText(row.data[task.query.dataset === "bills" ? "PARENT" : "STOCKITEMNAME"]);
      if (parent && parent !== task.query.parent) throw invalid();
      const parentGuid = scalarText(row.data.PARENTGUID);
      if (parentGuid && parentGuid !== task.query.parentId) throw invalid();
    }
  }
}

export function createTallyResearchService({ authority, rpc = callTallyResearchQueue, reference = approvalReference }: {
  authority?: TallyBridgeAuthority; rpc?: Rpc; reference?: () => string;
} = {}) {
  function currentAuthority() {
    const approval = reference();
    if (!authority) throw new ChannelError("independent_authority_unavailable", 503);
    return { approval, authority };
  }
  const queue = async (action: string, input: Record<string, unknown>) => {
    const result = await rpc(action, input);
    if (result?.cleanupUnavailable) throw new ChannelError("cleanup_unavailable", 503);
    return result;
  };
  return {
    assertAvailable: currentAuthority,
    async worker(authorization: string | null, proof: string | null, body: Record<string, unknown>) {
      const { approval, authority } = currentAuthority();
      const bearer = authorization?.startsWith("Bearer ") ? authorization.slice(7) : "";
      if (!TOKEN.test(bearer) || !proof || proof.length > 4096) throw new ChannelError("unauthorized", 401);
      const { action } = body;
      if (action !== "describe" && action !== "submit" && action !== "status") throw invalid();
      requireKeys(body, ["action", "ref", ...(action === "describe" ? [] : ["kind", "payload", action === "submit" ? "idempotencyKey" : "jobId"])]);
      const ref = parse(() => parseTallyReadRef(body.ref));
      requireKeys(body.ref as Record<string, unknown>, ["erpConnectionId","deviceId","companyGuid"]);
      readId(ref.erpConnectionId); readId(ref.deviceId);
      const task = action === "describe" ? null : parse(() => parseTallyReadTask(body.kind, body.payload));
      if (task && (task.ref.erpConnectionId !== ref.erpConnectionId || task.ref.deviceId !== ref.deviceId || task.ref.companyGuid !== ref.companyGuid)) throw invalid();
      const selector: Record<string, string> = {};
      if (action === "submit") {
        if (typeof body.idempotencyKey !== "string" || !HASH.test(body.idempotencyKey)) throw invalid();
        selector.idempotencyKey = body.idempotencyKey;
      }
      if (action === "status") selector.jobId = readId(body.jobId);
      const taskInput: Record<string, JsonValue> = {};
      if (task) {
        taskInput.kind = task.kind;
        taskInput.payload = tallyTaskPayload(task);
      }
      const invocation = { action, ref: { ...ref }, ...taskInput, ...selector };
      const binding = await authority.verifyInvocation(proof, hash(canonicalJson(invocation)), invocation);
      if (!binding || binding.provider !== "tally.bridge" || binding.erpConnectionId !== ref.erpConnectionId ||
        binding.deviceId !== ref.deviceId || binding.companyGuid !== ref.companyGuid || !await authority.isCurrent(binding)) throw denied();
      const input = { ...ref, ...taskInput, ...selector, binding, businessId: binding.businessId, approvalReference: approval, tokenHash: hash(bearer) };
      const result = await queue(action, input);
      if (action === "status") {
        if (!await authority.isCurrent(binding)) throw denied();
        if (result?.xml && typeof result.xml === "string") {
          const { xml, ...fields } = result;
          if (hash(xml) !== fields.sha256) throw new ChannelError("bridge_result_integrity", 503);
          return { ...fields, encodedXml: Buffer.from(xml).toString("base64") };
        }
        return result;
      }
      if (!result || !await authority.isCurrent(binding)) throw denied();
      if (result.queueFull) throw new ChannelError("queue_full", 429);
      return action === "describe" ? { ...result, provider: "tally", status: "connected" } : result;
    },

    async device(device: Device, body: Record<string, unknown>) {
      const { approval, authority } = currentAuthority();
      const input = { businessId: device.business_id, deviceId: device.id, tokenVersion: device.token_version, approvalReference: approval };
      const { action } = body;
      if (action === "poll") {
        requireKeys(body, ["action"]);
        return { task: await queue("poll", input) };
      }
      if (action !== "prepare" && action !== "authorize" && action !== "complete") throw invalid();
      requireKeys(body, ["action", "jobId", "lease", ...(action === "complete" ? ["errorCode", "encodedXml"] : [])]);
      const claim = { ...input, jobId: readId(body.jobId), lease: readId(body.lease) };
      const row: JobScope | null = await queue("inspect", claim);
      if (!row || row.businessId !== device.business_id || row.deviceId !== device.id) throw denied();
      if (!(await authority.isCurrent(row.binding))) {
        await queue("discard", claim);
        throw denied();
      }
      const task = parse(() => parseTallyReadTask(row.kind, row.payload));
      if (task.ref.erpConnectionId !== row.erpConnectionId || task.ref.companyGuid !== row.companyGuid || task.ref.deviceId !== device.id ||
        row.binding.erpConnectionId !== row.erpConnectionId || row.binding.companyGuid !== row.companyGuid ||
        row.binding.deviceId !== device.id || row.binding.businessId !== device.business_id) throw denied();
      if (action === "prepare") {
        const { dataset, from, to, asOf, parentId } = task.query;
        return { connectionId: row.erpConnectionId, company: row.company, companyGuid: row.companyGuid,
          spec: { kind: task.kind, dataset, from, to, asOf, ...(parentId ? { parentId } : {}) } };
      }
      if (action === "authorize") {
        if (!await queue("dispatch", claim)) throw denied();
        return { ok: true };
      }

      let xml: string | undefined;
      let sha256: string | undefined;
      let errorCode = body.errorCode;
      if (typeof body.encodedXml === "string" && errorCode === undefined) {
        const bytes = body.encodedXml.length <= Math.ceil(MAX_TALLY_XML_BYTES / 3) * 4
          ? Buffer.from(body.encodedXml, "base64")
          : null;
        if (!bytes || bytes.length > MAX_TALLY_XML_BYTES) errorCode = "oversized";
        else try {
          if (!bytes.length || bytes.toString("base64") !== body.encodedXml) throw invalid();
          const decoded = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
          if (decoded.includes("\0")) throw invalid();
          validateResult(task, decoded);
          xml = decoded;
          sha256 = hash(bytes);
        } catch { errorCode = "malformed"; }
      }
      if (xml === undefined && (typeof errorCode !== "string" || !failureCodes.has(errorCode))) throw invalid();
      if (!await authority.isCurrent(row.binding) || !await queue("complete", { ...claim, xml, sha256, errorCode })) throw denied();
      return { ok: true };
    },
  };
}

// Only the isolated Bridge research deployment receives the function-only verifier login.
const verifierUrl = process.env.RESEARCH_BRIDGE_VERIFIER_DATABASE_URL;
const verifier = verifierUrl ? createDatabaseTallyVerifier(createResearchPool(verifierUrl, 4)) : undefined;
const service = createTallyResearchService({ authority: verifier });
const json = (data: unknown, status = 200) => Response.json(data, { status, headers: { "cache-control": "no-store" } });

export function authenticateResearchDevice(authorization: string | null, now = Date.now()): Device | null {
  const bearer = authorization?.startsWith("Bearer ") ? authorization.slice(7) : "";
  if (!bearer || bearer.length > 2048) return null;
  const claims = verifyAccessToken(bearer, now);
  if (!claims || !UUID.test(claims.sub) || !UUID.test(claims.biz) || !Number.isSafeInteger(claims.tv) || claims.tv < 1 ||
    !Number.isSafeInteger(claims.exp) || claims.exp * 1000 <= now) return null;
  // The queue checks current membership, token epoch and unpairing on every phase.
  return { id: claims.sub, business_id: claims.biz, token_version: claims.tv };
}

export function tallyResearchRoute(type: "device" | "worker") {
  return async (request: Request) => {
    try {
      const { approval } = service.assertAvailable();
      if (!await verifier?.ready(approval)) throw new ChannelError("disabled", 404);
      const authorization = request.headers.get("authorization");
      const device = type === "device" ? authenticateResearchDevice(authorization) : null;
      if (type === "device" && !device) throw denied();
      const limit = type === "device" ? 2_800_000 : 8192;
      const stream = request.body?.getReader();
      if (!stream) throw invalid();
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
      const parsed: unknown = parse(() => JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks))));
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw invalid();
      const body = parsed as Record<string, unknown>;
      return json(device ? await service.device(device, body) : await service.worker(authorization, request.headers.get("research-delegation"), body));
    } catch (error) {
      if (error instanceof ChannelError) return json({ code: error.code }, error.status);
      if (typeof error === "object" && error && "status" in error && error.status === 401) return json({ code: "unauthorized" }, 401);
      return json({ code: "bridge_research_unavailable" }, 503);
    }
  };
}
