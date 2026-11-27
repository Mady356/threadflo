import { generateSealingKeyPair } from "./sealing";
import type { Db } from "./db";
import type { Credentials, LocalConnectorClient } from "./contract";
import type { Transport } from "./http";
import * as web from "./connections";
import { drainOps } from "./operations";

/**
 * TEST HARNESS ONLY. The revision-2 lifecycle signatures, routed through the worker queue, for provider test suites
 * that play both tiers in one process. Not imported by any route or worker; refuses to load in production.
 *   import { connectWithCredentials, completeOAuth, checkHealth, discoverDatasets, fetchProviderDocument } from "../../lib/research/testing";
 * The pool may be an owner pool (as in revision-2 harnesses) or separate web/worker pools via `useWorkerPool`.
 */
if (process.env.NODE_ENV === "production") throw new Error("lib/research/testing is a test harness");

// A throwaway key pair when the harness has none; real deployments never reach this module.
if (!process.env.RESEARCH_CREDENTIAL_PRIVATE_KEYS) {
  const k = generateSealingKeyPair();
  process.env.RESEARCH_CREDENTIAL_PRIVATE_KEYS = k.privateKey;
  process.env.RESEARCH_CREDENTIAL_PUBLIC_KEY = k.publicKey;
}

let workerPool: Db | null = null;
export const useWorkerPool = (db: Db | null) => { workerPool = db; };

async function viaWorker(db: Db, actor: string, q: Promise<{ operation: string }>, transport?: Transport, local?: LocalConnectorClient): Promise<any> {
  const { operation } = await q;
  await drainOps({ db: workerPool ?? db, workerId: "test-ops", transport, localConnector: local ? () => local : undefined });
  const row = await web.operationStatus(db, actor, operation);
  if (row.status === "succeeded") return row.result;
  if (row.status === "failed" || row.status === "cancelled") throw web.operationError(row);
  throw new Error(`operation ${operation} is still ${row.status}`);
}

export const connectWithCredentials = (db: Db, actor: string, input: { tenantId: string; provider: string; credentials: Credentials; host?: string }, transport?: Transport, local?: LocalConnectorClient) =>
  viaWorker(db, actor, web.requestConnect(db, actor, input), transport, local);
export const completeOAuth = (db: Db, actor: string, input: { state: string; code: string; callbackQuery?: string }, transport?: Transport) => viaWorker(db, actor, web.completeOAuth(db, actor, input), transport);
export const checkHealth = (db: Db, actor: string, connectionId: string, transport?: Transport) => viaWorker(db, actor, web.requestHealth(db, actor, connectionId), transport);
export const discoverDatasets = (db: Db, actor: string, connectionId: string, transport?: Transport, local?: LocalConnectorClient) => viaWorker(db, actor, web.requestDiscovery(db, actor, connectionId), transport, local);
export const fetchProviderDocument = (db: Db, actor: string, recordId: string, transport?: Transport) => viaWorker(db, actor, web.requestDocument(db, actor, recordId), transport);
/** Disconnect, then run the queued provider-side revocation, as revision 2 did in one call. */
export async function disconnect(db: Db, actor: string, connectionId: string, transport?: Transport) {
  const d = await web.disconnect(db, actor, connectionId);
  if (!d.operation) return d;
  const r = await viaWorker(db, actor, Promise.resolve({ operation: d.operation }), transport);
  return { status: d.status, revoke: r?.revoke ?? d.revoke };
}
export { beginOAuth } from "./connections";
