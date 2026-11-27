import { tallyTaskPayload } from "@/lib/bridge/erp/tally-research-task";
import { AuthorizationRequired, RateLimited, TransientProviderError, type Credentials } from "../contract";
import { assertProviderPermitted, liveStatus } from "../gate";
import { createTallyBridgeResearchClient, type BridgeReadChannel } from "./tally-bridge-client";

export function createAuthorizedTallyConnector({ tenantId, operationalBusinessId, credentials }: {
  tenantId: string; operationalBusinessId: string; credentials: Credentials;
}) {
  const gate = () => {
    assertProviderPermitted({ id: "tally.bridge", synthetic: false });
    if (!liveStatus().live) throw new AuthorizationRequired("Bridge research transport is disabled");
  };
  gate();
  const endpoint = new URL(process.env.RESEARCH_TALLY_BRIDGE_ORIGIN ?? "");
  if (endpoint.protocol !== "https:" || endpoint.username || endpoint.password || endpoint.pathname !== "/" || endpoint.search || endpoint.hash)
    throw new Error("Set RESEARCH_TALLY_BRIDGE_ORIGIN to the authorized Bridge HTTPS origin");
  const token = credentials.bridge_read_token;
  if (!/^[A-Za-z0-9_-]{43}$/.test(token ?? "")) throw new AuthorizationRequired("The Bridge research grant is missing or invalid");
  const url = new URL("/api/bridge/research/tally", endpoint);
  async function request<T>(input: Record<string, unknown>): Promise<T> {
    gate();
    let response: Response;
    try {
      response = await fetch(url, {
        method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: JSON.stringify({ tenantId, businessId: operationalBusinessId, ...input }), redirect: "error",
        cache: "no-store", signal: AbortSignal.timeout(12_000),
      });
    } catch {
      throw new TransientProviderError("Bridge research channel is unreachable");
    }
    if (response.status === 401 || response.status === 403 || response.status === 404) {
      throw Object.assign(new AuthorizationRequired("Bridge research authorization is unavailable or was withdrawn"), { code: "scope_mismatch" });
    }
    if (response.status === 429) throw new RateLimited(5_000);
    if (!response.ok) throw new TransientProviderError("Bridge research channel refused the request");
    const reader = response.body?.getReader();
    const parts: Uint8Array[] = [];
    let size = 0;
    if (reader) {
      while (true) {
        const part = await reader.read();
        if (part.done) break;
        size += part.value.length;
        if (size > 2_800_000) {
          await reader.cancel();
          throw new TransientProviderError("Bridge research reply exceeded the transport limit");
        }
        parts.push(part.value);
      }
    }
    try { return JSON.parse(Buffer.concat(parts).toString("utf8")) as T; }
    catch { throw new TransientProviderError("Bridge research channel returned an invalid reply"); }
  }

  const channel: BridgeReadChannel = {
    describeConnection: (ref) => request({ action: "describe", ref }),
    enqueueRead: (task) => request({ action: "submit", ref: task.payload, ...task }),
    async jobStatus(jobId, task) {
      try {
        type Status = NonNullable<Awaited<ReturnType<BridgeReadChannel["jobStatus"]>>>;
        const result = await request<(Status & { encodedXml?: string }) | null>({ action: "status", ref: task.ref, kind: task.kind, payload: tallyTaskPayload(task), jobId });
        if (!result) return null;
        const { encodedXml, ...status } = result;
        return { ...status, ...(encodedXml ? { xml: Buffer.from(encodedXml, "base64").toString("utf8") } : {}) };
      } catch (error) {
        if (error instanceof AuthorizationRequired) return { state: "failed", errorCode: "scope_mismatch" };
        throw error;
      }
    },
  };
  return createTallyBridgeResearchClient(channel, { operationalBusinessId });
}
