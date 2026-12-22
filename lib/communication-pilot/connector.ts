import { createHash, randomBytes } from "node:crypto";
import { ingestPayload, providerFor } from "./service";
import { connectorStates, type ConnectorState, type IngestCounts, type PilotAccount, type PilotStore } from "./store";

/**
 * The API for HQ's own connector (hq-whatsapp-mac). A key opens one account and does two things: read which numbers
 * that account tracks, and add events for them. It cannot read chats back, change what is tracked, or reach anything
 * else in HQ. HQ stores only the key's hash; making a new key ends the old one.
 */
const KEY = /^tfwa_[A-Za-z0-9_-]{43}$/;
export const connectorKeyHash = (key: string) => createHash("sha256").update(`connector:${key}`).digest("hex");
export const maximumConnectorBytes = 512 * 1024;
const maximumEvents = 200;

export async function createConnectorKey(store: PilotStore, account: PilotAccount) {
  if (account.providerKind !== "linked_device" || account.state !== "active") throw Error("This account does not use the Mac connector");
  const key = `tfwa_${randomBytes(32).toString("base64url")}`;
  await store.setConnectorKey(account.id, connectorKeyHash(key));
  return key;
}

type Reply = { status: number; body: Record<string, unknown> };
const refuse = (status: number, error: string): Reply => ({ status, body: { error } });

export async function connectorAccount(store: PilotStore, authorization: string | null) {
  const key = authorization?.startsWith("Bearer ") ? authorization.slice(7) : "";
  if (!KEY.test(key)) return null;
  const account = await store.accountByConnectorKey(connectorKeyHash(key));
  return account?.providerKind === "linked_device" ? account : null;
}

export async function handleConnector(store: PilotStore, account: PilotAccount, body: any): Promise<Reply> {
  // The Mac unlinks its own storage on this answer.
  if (account.state !== "active") return refuse(410, "revoked");
  if (account.chatPolicy.mode !== "allowlist") return refuse(409, "allowlist_required");

  if (body?.action === "sync") {
    if (!connectorStates.includes(body.state)) return refuse(400, "invalid_command");
    await store.connectorSeen(account.id, body.state as ConnectorState);
    return { status: 200, body: { label: account.label, phone: account.routingKey, tracked: account.chatPolicy.numbers } };
  }

  if (body?.action === "events") {
    if (!Array.isArray(body.events) || !body.events.length || body.events.length > maximumEvents) return refuse(400, "invalid_command");
    const inner = providerFor(account);
    let malformed = 0;
    // One bad event never blocks the rest: it is counted, and the Mac does not send it again.
    const provider = Object.assign(Object.create(inner) as typeof inner, {
      normalize: (events: unknown) => (events as unknown[]).flatMap((event) => {
        try { return inner.normalize(event); } catch { malformed++; return []; }
      }),
    });
    const counts: IngestCounts = await ingestPayload(store, account, provider, body.events, body.history === true ? "history" : "webhook");
    return { status: 200, body: { ...counts, malformed } };
  }
  return refuse(400, "invalid_command");
}
