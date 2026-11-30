import { createHmac } from "node:crypto";
import { AuthorizationRequired, RateLimited, type Credentials } from "./contract";
import type { Db, Tx } from "./db";

type Connection = { id: string; credential_epoch: number; credential_revision: number; provider: string };
type RefreshResult = { credentials: Credentials; expiresAt?: string };
type Reservation = { state: "inactive" | "updated" | "busy" | "shared" | "uncertain" | "reserved"; id?: string };

/** Reserve before provider egress. A failed/ambiguous call must be reconciled before reuse. */
export async function refreshUnderReservation(
  db: Db,
  worker: <T>(run: (tx: Tx) => Promise<T>) => Promise<T>,
  connection: Connection,
  intent: { kind: "run" | "operation"; id: string; lease: string },
  previous: Credentials,
  refresh: () => Promise<RefreshResult>,
  validate: (credentials: Credentials) => Promise<void>,
  seal: (credentials: Credentials) => string,
  fixtureTransport: boolean,
): Promise<RefreshResult | null> {
  const key = process.env.RESEARCH_REFRESH_HMAC_KEY
    ?? (fixtureTransport && process.env.NODE_ENV !== "production" && !process.env.VERCEL_ENV ? "fixture-only-research-refresh-key" : "");
  if (key.length < 32) throw new AuthorizationRequired("Research refresh fingerprint key is unavailable");
  const grant = previous.refresh_token ?? previous.token ?? previous.access_token;
  if (!grant) throw new AuthorizationRequired("Research refresh grant identity is unavailable");
  const fingerprint = createHmac("sha256", key).update(grant).digest("hex");
  const reservation = await worker(async tx => (await tx.query<{ decision: Reservation }>(
    "select research.reserve_refresh($1,$2,$3,$4,$5,$6,$7) as decision",
    [connection.id, connection.credential_epoch, connection.credential_revision, intent.kind, intent.id, intent.lease, fingerprint],
  )).rows[0].decision);
  if (reservation.state === "updated") return null;
  if (reservation.state === "busy") throw new RateLimited(5000);
  if (reservation.state === "shared") throw new AuthorizationRequired("This provider grant may be shared with another research connection");
  if (reservation.state !== "reserved" || !reservation.id) throw new AuthorizationRequired(
    reservation.state === "uncertain" ? "A prior provider renewal needs reconciliation" : "Connection is no longer active",
  );

  const finish = (sealed: string | null, expiresAt: string | null) =>
    db.query("select research.finish_refresh($1,$2,$3,$4) as stored", [reservation.id, intent.lease, sealed, expiresAt]);
  let replacementReceived = false;
  try {
    const replacement = await refresh();
    replacementReceived = true;
    await validate(replacement.credentials);
    const result = await worker(tx => tx.query("select research.finish_refresh($1,$2,$3,$4) as stored",
      [reservation.id, intent.lease, seal(replacement.credentials), replacement.expiresAt ?? null]));
    if (!result.rows[0]?.stored) throw new AuthorizationRequired("Connection is no longer active; refreshed credentials were discarded");
    return replacement;
  } catch (error) {
    if (error instanceof RateLimited && !replacementReceived) {
      await db.query("select research.release_throttled_refresh($1,$2)", [reservation.id, intent.lease]).catch(() => undefined);
    } else await finish(null, null).catch(() => undefined);
    throw error;
  }
}
