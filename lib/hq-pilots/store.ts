import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import type { PulseSnapshot } from "@/lib/intelligence/pilot-pulse/types";
import { GONE_DAYS, MAX_SHOPS, noted, readShop, receive, without, type Counts } from "./rules";
import { indiaDay, PilotsError, type Shop } from "./view";

/**
 * Pilots storage (supabase/hq/025_pilots.sql, docs/architecture/hq-pilots.md). Founders list the shops. The app's one
 * key does three things: read the listed business ids, replace the counts, and say that a run failed. It reads nothing
 * else back. Nothing here logs a value.
 */

type Db = Pick<Pool, "query">;
type Json = Record<string, unknown>;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const idOf = (value: unknown) => { if (typeof value !== "string" || !uuid.test(value)) throw new PilotsError("invalid_command"); return value; };
const stamp = (column: string) => `to_char(${column} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS ${column}`;
const day = (column: string) => `to_char(${column}, 'YYYY-MM-DD') AS ${column}`;

/** What the app may send at once. A week of counts for a few shops is far smaller. */
export const maximumPilotBytes = 4_000_000;
const maximumStored = 3_500_000;
const KEY = /^tfpl_[A-Za-z0-9_-]{43}$/;
const CODE = /^[a-z0-9][a-z0-9_.:-]{0,47}$/;
const keyHash = (key: string) => createHash("sha256").update("pilots:" + key).digest("hex");

// The migration is applied by hand, some time after this code. Until it is seen once, each use asks first.
let stored = false;
export async function pilotsStored(db: Db) {
  if (stored) return true;
  const { rows: [row] } = await db.query(`SELECT to_regclass('threadflo_hq.pilot_shops') IS NOT NULL AND to_regclass('threadflo_hq.pilot_link') IS NOT NULL
    AND to_regclass('threadflo_hq.pilot_counts') IS NOT NULL AND to_regclass('threadflo_hq.pilot_problems') IS NOT NULL AS found`);
  return stored = Boolean(row?.found);
}
/** For tests that drop and re-create the tables. */
export const forgetPilotsStored = () => { stored = false; };
async function ready(db: Db) { if (!(await pilotsStored(db).catch(() => false))) throw new PilotsError("pilots_unstored", 409); }

async function transaction<T>(db: Pool, run: (client: PoolClient) => Promise<T>) {
  const client = await db.connect();
  try {
    await client.query("BEGIN");
    await client.query("SET LOCAL statement_timeout = '15s'");
    // One writer at a time: a founder removing a shop and the app's hourly report must not cross.
    await client.query("SELECT pg_advisory_xact_lock(hashtext('threadflo_hq.pilots'))");
    const value = await run(client);
    await client.query("COMMIT");
    return value;
  } catch (error) { await client.query("ROLLBACK").catch(() => undefined); throw error; }
  finally { client.release(); }
}

// ------------------------------------------------------------------ Shops

const shop = (row: Json): Shop => ({ id: row.id as string, version: row.version as number, name: row.name as string, business: row.business_id as string, kind: row.kind as Shop["kind"],
  startedOn: row.started_on as string, agreedOn: (row.agreed_on as string) ?? null, lastActiveOn: (row.last_active_on as string) ?? null });
const shopColumns = `id, version, name, business_id, kind, ${day("started_on")}, ${day("agreed_on")}, ${day("last_active_on")}`;

export async function pilotShops(db: Db): Promise<Shop[]> {
  return (await db.query(`SELECT ${shopColumns} FROM threadflo_hq.pilot_shops WHERE deleted_at IS NULL ORDER BY started_on, created_at, id LIMIT ${MAX_SHOPS}`)).rows.map(shop);
}

const duplicate = (error: unknown) => (error as { code?: unknown })?.code === "23505";

/** Takes every count about one business out of what HQ holds. */
async function forget(client: Db, business: string) {
  const { rows: [row] } = await client.query(`SELECT snapshot FROM threadflo_hq.pilot_counts WHERE slot`);
  if (row) await client.query(`UPDATE threadflo_hq.pilot_counts SET snapshot=$1::jsonb WHERE slot`, [JSON.stringify(without(row.snapshot as PulseSnapshot, business))]);
  await client.query(`DELETE FROM threadflo_hq.pilot_problems WHERE business_id=$1`, [business]);
}

/** Add a shop (no `id`) or edit one (`id` and the `version` the founder was shown). A stale edit is refused. */
export async function saveShop(db: Pool, founder: string, input: Json, now: string = new Date().toISOString()) {
  const fields = readShop(input, indiaDay(now));
  await ready(db);
  const values = [fields.name, fields.business, fields.kind, fields.startedOn, fields.agreedOn];
  try {
    return await transaction(db, async client => {
      if (input.id === undefined || input.id === null) {
        const { rows: [count] } = await client.query(`SELECT count(*)::int AS n FROM threadflo_hq.pilot_shops WHERE deleted_at IS NULL`);
        if (count.n >= MAX_SHOPS) throw new PilotsError("too_many", 409);
        const id = randomUUID();
        await client.query(`INSERT INTO threadflo_hq.pilot_shops (id, created_by, updated_by, name, business_id, kind, started_on, agreed_on) VALUES ($1, $2, $2, $3, $4, $5, $6, $7)`, [id, founder, ...values]);
        return { ok: true, id };
      }
      const id = idOf(input.id);
      if (!Number.isInteger(input.version)) throw new PilotsError("invalid_command");
      const { rows: [before] } = await client.query(`SELECT business_id, version FROM threadflo_hq.pilot_shops WHERE id=$1 AND deleted_at IS NULL FOR UPDATE`, [id]);
      if (!before) throw new PilotsError("not_found", 404);
      if (before.version !== input.version) throw new PilotsError("stale", 409);
      // A corrected business id is a different business: what was counted under the old one goes, and the last active day with it.
      const moved = before.business_id !== fields.business;
      await client.query(`UPDATE threadflo_hq.pilot_shops SET name=$3, business_id=$4, kind=$5, started_on=$6, agreed_on=$7, last_active_on=CASE WHEN $8 THEN NULL ELSE last_active_on END,
        version=version+1, updated_by=$2, updated_at=clock_timestamp() WHERE id=$1`, [id, founder, ...values, moved]);
      if (moved) await forget(client, before.business_id);
      return { ok: true, id };
    });
  } catch (error) {
    if (duplicate(error)) throw new PilotsError("duplicate_shop", 409);
    throw error;
  }
}

/** Takes a shop off the page. Its row is kept, hidden; its counts are removed. The app stops reading it at its next run. */
export async function removeShop(db: Pool, founder: string, input: Json) {
  const id = idOf(input.id);
  await ready(db);
  return transaction(db, async client => {
    const { rows: [row] } = await client.query(`UPDATE threadflo_hq.pilot_shops SET deleted_at=clock_timestamp(), deleted_by=$2, updated_by=$2, updated_at=clock_timestamp(), version=version+1
      WHERE id=$1 AND deleted_at IS NULL RETURNING business_id`, [id, founder]);
    if (!row) throw new PilotsError("not_found", 404);
    await forget(client, row.business_id);
    return { ok: true };
  });
}

// ------------------------------------------------------------------ The link

export type LinkRow = { keyMadeAt: string | null; askedAt: string | null; reportedAt: string | null; failedAt: string | null; failedCode: string | null };

export async function linkRow(db: Db): Promise<LinkRow | null> {
  const { rows: [row] } = await db.query(`SELECT ${stamp("key_made_at")}, ${stamp("asked_at")}, ${stamp("reported_at")}, ${stamp("failed_at")}, failed_code FROM threadflo_hq.pilot_link WHERE slot`);
  return row ? { keyMadeAt: row.key_made_at, askedAt: row.asked_at ?? null, reportedAt: row.reported_at ?? null, failedAt: row.failed_at ?? null, failedCode: row.failed_code ?? null } : null;
}

/** A new key for the app. It is returned once and only its hash is kept. The key before it stops working at once. */
export async function makeKey(db: Db, founder: string) {
  await ready(db);
  const key = "tfpl_" + randomBytes(32).toString("base64url");
  await db.query(`INSERT INTO threadflo_hq.pilot_link (slot, key_hash, key_made_by) VALUES (true, $1, $2)
    ON CONFLICT (slot) DO UPDATE SET key_hash=excluded.key_hash, key_made_by=excluded.key_made_by, key_made_at=clock_timestamp()`, [keyHash(key), founder]);
  return { ok: true, key };
}

/** True when the caller holds the app's key. */
export async function appKey(db: Db, authorization: string | null) {
  const key = authorization?.startsWith("Bearer ") ? authorization.slice(7) : "";
  if (!KEY.test(key) || !(await pilotsStored(db))) return false;
  return Boolean((await db.query(`SELECT 1 FROM threadflo_hq.pilot_link WHERE slot AND key_hash=$1`, [keyHash(key)])).rowCount);
}

// ------------------------------------------------------------------ What the app sends

export async function storedCounts(db: Db): Promise<Counts | null> {
  const { rows: [row] } = await db.query(`SELECT snapshot, unread FROM threadflo_hq.pilot_counts WHERE slot`);
  return row ? { snapshot: row.snapshot as PulseSnapshot, unread: (row.unread as Record<string, string>) ?? {} } : null;
}

/** When each problem was first seen, by its fingerprint. */
export async function problemsSeen(db: Db): Promise<Record<string, string>> {
  const { rows } = await db.query(`SELECT fingerprint, ${stamp("first_seen")} FROM threadflo_hq.pilot_problems LIMIT 5000`);
  return Object.fromEntries(rows.map(row => [row.fingerprint, row.first_seen]));
}

const failed = (db: Db, code: string, now: string) => db.query(`UPDATE threadflo_hq.pilot_link SET failed_at=$2, failed_code=$1 WHERE slot`, [code, now]);

/**
 * One call from the app. `shops`: the business ids to read, and nothing else about them. `snapshot`: this run's counts,
 * which replace the last ones. `failed`: the run could not be done, with a short code. Anything else is refused.
 */
export async function handleReport(db: Pool, body: unknown, now: string = new Date().toISOString()): Promise<Json> {
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new PilotsError("invalid_command");
  const input = body as Json;
  if (input.action === "shops") {
    const shops = await pilotShops(db);
    await db.query(`UPDATE threadflo_hq.pilot_link SET asked_at=$1 WHERE slot`, [now]);
    return { shops: shops.map(item => item.business) };
  }
  if (input.action === "failed") {
    if (typeof input.reason !== "string" || !CODE.test(input.reason)) throw new PilotsError("invalid_command");
    await failed(db, input.reason, now);
    return { ok: true };
  }
  if (input.action !== "snapshot") throw new PilotsError("invalid_command");
  try {
    return await transaction(db, async client => {
      const shops = await pilotShops(client);
      const counts = receive(input.snapshot, input.unread, shops.map(item => item.business), now);
      const text = JSON.stringify(counts.snapshot);
      if (Buffer.byteLength(text) > maximumStored) throw new PilotsError("snapshot_too_large", 413);
      await client.query(`INSERT INTO threadflo_hq.pilot_counts (slot, snapshot, unread, generated_at, received_at) VALUES (true, $1::jsonb, $2::jsonb, $3, $4)
        ON CONFLICT (slot) DO UPDATE SET snapshot=excluded.snapshot, unread=excluded.unread, generated_at=excluded.generated_at, received_at=excluded.received_at`,
        [text, JSON.stringify(counts.unread), counts.snapshot.generatedAt, now]);
      const { problems, active } = noted(counts.snapshot, shops);
      // A problem that was gone for more than two days and is back counts as new.
      if (problems.length) await client.query(`INSERT INTO threadflo_hq.pilot_problems (fingerprint, business_id, first_seen, last_seen)
        SELECT f, b, $3::timestamptz, $3::timestamptz FROM unnest($1::text[], $2::uuid[]) AS seen(f, b)
        ON CONFLICT (fingerprint) DO UPDATE SET last_seen=excluded.last_seen,
          first_seen=CASE WHEN threadflo_hq.pilot_problems.last_seen < excluded.last_seen - make_interval(days => $4) THEN excluded.first_seen ELSE threadflo_hq.pilot_problems.first_seen END`,
        [problems.map(item => item.fingerprint), problems.map(item => item.business), now, GONE_DAYS]);
      await client.query(`DELETE FROM threadflo_hq.pilot_problems WHERE last_seen < $1::timestamptz - interval '30 days'`, [now]);
      if (active.length) await client.query(`UPDATE threadflo_hq.pilot_shops s SET last_active_on=greatest(coalesce(s.last_active_on, seen.d), seen.d)
        FROM unnest($1::uuid[], $2::date[]) AS seen(b, d) WHERE s.business_id=seen.b AND s.deleted_at IS NULL`, [active.map(item => item.business), active.map(item => item.day)]);
      await client.query(`UPDATE threadflo_hq.pilot_link SET reported_at=$1 WHERE slot`, [now]);
      return { ok: true, shops: counts.snapshot.organisations.length };
    });
  } catch (error) {
    // HQ says on the page that it refused what the app sent. The app is told too, and sends nothing more this run.
    if (error instanceof PilotsError && (error.code === "snapshot_refused" || error.code === "snapshot_too_large")) await failed(db, error.code, now).catch(() => undefined);
    throw error;
  }
}
