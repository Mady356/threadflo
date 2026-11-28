import { createHash } from "node:crypto";
import { isIP } from "node:net";
import { MAX_TALLY_XML_BYTES } from "@/lib/bridge/erp/xml";
import { tallyTaskPayload } from "@/lib/bridge/erp/tally-research-task";
import { AuthorizationRequired, RateLimited, TransientProviderError, type Credentials } from "../contract";
import { assertProviderPermitted, liveStatus } from "../gate";
import { canonicalJson, type JsonValue } from "../json";
import { pinnedHttpsTransport } from "../http";
import { createTallyBridgeResearchClient, type BridgeReadChannel } from "./tally-bridge-client";

export function createAuthorizedTallyConnector({ operationalBusinessId, credentials, issueProof }: {
  operationalBusinessId: string; credentials: Credentials;
  issueProof: (requestSha256: string) => Promise<string>;
}) {
  const gate = () => {
    assertProviderPermitted({ id: "tally.bridge", synthetic: false });
    if (!liveStatus().live) throw new AuthorizationRequired("Bridge research transport is disabled");
  };
  gate();
  const endpoint = new URL(process.env.RESEARCH_TALLY_BRIDGE_ORIGIN ?? "");
  if (endpoint.protocol !== "https:" || endpoint.username || endpoint.password || endpoint.port || isIP(endpoint.hostname) || endpoint.hostname.startsWith("[") || endpoint.pathname !== "/" || endpoint.search || endpoint.hash)
    throw new Error("Set RESEARCH_TALLY_BRIDGE_ORIGIN to the authorized Bridge HTTPS origin");
  const token = credentials.bridge_read_token;
  if (!/^[A-Za-z0-9_-]{43}$/.test(token ?? "")) throw new AuthorizationRequired("The Bridge research grant is missing or invalid");
  const url = new URL("/api/bridge/research/tally", endpoint);
  async function request<T>(input: Record<string, unknown>): Promise<T> {
    gate();
    const requestSha256 = createHash("sha256").update(canonicalJson(input as JsonValue)).digest("hex");
    const proof = await issueProof(requestSha256);
    if (!proof || proof.length > 4096) throw new AuthorizationRequired("Independent Bridge invocation proof is unavailable");
    let response;
    try {
      response = await pinnedHttpsTransport({
        url: url.href,
        method: "POST",
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json", "research-delegation": proof },
        body: JSON.stringify(input),
      }, { maxBytes: 2_800_000, timeoutMs: 12_000 });
    } catch {
      throw new TransientProviderError("Bridge research channel is unreachable");
    }
    if (response.status === 401 || response.status === 403 || response.status === 404) {
      throw Object.assign(new AuthorizationRequired("Bridge research authorization is unavailable or was withdrawn"), { code: "scope_mismatch" });
    }
    if (response.status === 429) throw new RateLimited(5_000);
    if (response.status !== 200) throw new TransientProviderError("Bridge research channel refused the request");
    try { return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(response.bytes)) as T; }
    catch { throw new TransientProviderError("Bridge research channel returned an invalid reply"); }
  }

  const channel: BridgeReadChannel = {
    describeConnection: (ref) => request({ action: "describe", ref }),
    enqueueRead: (task) => {
      const { erpConnectionId, deviceId, companyGuid } = task.payload;
      return request({ action: "submit", ref: { erpConnectionId, deviceId, companyGuid }, ...task });
    },
    async jobStatus(jobId, task) {
      try {
        type Status = NonNullable<Awaited<ReturnType<BridgeReadChannel["jobStatus"]>>>;
        const result = await request<(Status & { encodedXml?: string; sha256?: string }) | null>({ action: "status", ref: task.ref, kind: task.kind, payload: tallyTaskPayload(task), jobId });
        if (!result) return null;
        const { encodedXml, sha256, ...status } = result;
        if (status.state !== "done") return status;
        const bytes = Buffer.from(encodedXml ?? "", "base64");
        if (!bytes.length || bytes.length > MAX_TALLY_XML_BYTES || bytes.toString("base64") !== encodedXml
          || createHash("sha256").update(bytes).digest("hex") !== sha256)
          return { state: "failed", errorCode: "invalid_reply" };
        return { ...status, xml: new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes) };
      } catch (error) {
        if (error instanceof AuthorizationRequired) return { state: "failed", errorCode: "scope_mismatch" };
        throw error;
      }
    },
  };
  return createTallyBridgeResearchClient(channel, { operationalBusinessId });
}
