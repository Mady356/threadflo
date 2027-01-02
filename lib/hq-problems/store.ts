import { randomUUID } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import { above, below, depth, detailOf, grow, MOST_LEVELS, MOST_PROBLEMS, ProblemsError, readProblem, type Branch, type Problem } from "./view";

/**
 * Problems storage (supabase/hq/026_problems.sql, docs/architecture/hq-problems.md). Both founders read and change the
 * whole tree. Taking a problem off the page hides it with everything under it, and keeps the rows. Nothing here logs a value.
 */

type Db = Pick<Pool, "query">;
type Json = Record<string, unknown>;
type Labels = (founder: string) => string | null;
type Known = (id: string) => boolean;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const idOf = (value: unknown) => { if (typeof value !== "string" || !uuid.test(value)) throw new ProblemsError("invalid_command"); return value; };
const versionOf = (value: unknown) => { if (!Number.isInteger(value)) throw new ProblemsError("invalid_command"); return value as number; };

// The migration is applied by hand, some time after this code. Until it is seen once, each use asks first.
let stored = false;
export async function problemsStored(db: Db) {
  if (stored) return true;
  const { rows: [row] } = await db.query(`SELECT to_regclass('threadflo_hq.problems') IS NOT NULL AS found`);
  return stored = Boolean(row?.found);
}
/** For tests that drop and re-create the table. */
export const forgetProblemsStored = () => { stored = false; };
async function ready(db: Db) { if (!(await problemsStored(db).catch(() => false))) throw new ProblemsError("problems_unstored", 409); }

async function transaction<T>(db: Pool, run: (client: PoolClient) => Promise<T>) {
  await ready(db);
  const client = await db.connect();
  try {
    await client.query("BEGIN");
    await client.query("SET LOCAL statement_timeout = '15s'");
    // One change at a time: two founders moving and removing at once must not leave a problem under one that is gone.
    await client.query("SELECT pg_advisory_xact_lock(hashtext('threadflo_hq.problems'))");
    const value = await run(client);
    await client.query("COMMIT");
    return value;
  } catch (error) { await client.query("ROLLBACK").catch(() => undefined); throw error; }
  finally { client.release(); }
}

const problem = (row: Json, labels: Labels): Problem => ({ ...detailOf(row.detail), id: row.id as string, version: row.version as number, parent: (row.parent as string) ?? null, position: row.position as number,
  name: row.name as string, suggested: row.suggested as boolean, updatedBy: labels(row.updated_by as string), updatedAt: row.updated_at as string });
const columns = `id, version, parent, position, name, detail, suggested, updated_by, to_char(updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS updated_at`;

/** Every problem on the page, in no order: `grow` puts each in its place. */
export async function problemRows(db: Db, labels: Labels = () => null): Promise<Problem[]> {
  return (await db.query(`SELECT ${columns} FROM threadflo_hq.problems WHERE deleted_at IS NULL ORDER BY position, id LIMIT ${MOST_PROBLEMS * 2}`)).rows.map(row => problem(row, labels));
}

/** Writes the places 1, 2, 3… of the problems under one parent. A place is not a change to the problem, so its version stays. */
async function order(client: Db, ids: string[]) {
  if (ids.length) await client.query(`UPDATE threadflo_hq.problems p SET position=place.n FROM unnest($1::uuid[]) WITH ORDINALITY AS place(id, n) WHERE p.id=place.id AND p.position<>place.n`, [ids]);
}
const idsOf = (branches: Branch[]) => branches.map(branch => branch.id);
/** Postgres keeps the names inside a detail in an order of its own, so two are compared with their names sorted. */
const sorted = (value: unknown) => JSON.stringify(value, (_name, item) => item && typeof item === "object" && !Array.isArray(item) ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => a.localeCompare(b))) : item);

/** The problem a founder wants to change, as they last saw it. */
function shown(find: Map<string, Branch>, input: Json) {
  const id = idOf(input.id), version = versionOf(input.version), branch = find.get(id);
  if (!branch) throw new ProblemsError("not_found", 404);
  if (branch.version !== version) throw new ProblemsError("stale", 409);
  return branch;
}

/**
 * Add a problem (no `id`) or change one (`id` and the `version` the founder was shown). `parent` is the problem it sits
 * under; the problem statement is the one added with no parent. Changing the words of a suggestion makes them the
 * founder's own. Adding what a shop said does not: that is proof, not agreement.
 */
export async function saveProblem(db: Pool, founder: string, input: Json, known: Known) {
  return transaction(db, async client => {
    const { statement, find } = grow(await problemRows(client));
    if (input.id === undefined || input.id === null) {
      const id = randomUUID(), top = input.parent === null || input.parent === undefined;
      const { name, detail } = readProblem(input, top, known);
      if (top && statement) throw new ProblemsError("statement_there", 409);
      const over = top ? null : find.get(idOf(input.parent));
      if (!top && !over) throw new ProblemsError("no_parent", 409);
      if (over && over.level + 1 > MOST_LEVELS) throw new ProblemsError("too_deep", 409);
      if (find.size > MOST_PROBLEMS) throw new ProblemsError("too_many", 409);
      await client.query(`INSERT INTO threadflo_hq.problems (id, created_by, updated_by, parent, position, name, detail) VALUES ($1, $2, $2, $3, $4, $5, $6::jsonb)`,
        [id, founder, over?.id ?? null, (over?.under.length ?? 0) + 1, name, JSON.stringify(detail)]);
      if (over) await order(client, [...idsOf(over.under), id]);
      return { ok: true, id };
    }
    const branch = shown(find, input), top = branch.parent === null;
    // A part that has since left the Map stays until a founder takes it out, so that it never blocks another change.
    const { name, detail } = readProblem(input, top, id => known(id) || branch.parts.includes(id));
    const parent = top || input.parent === undefined ? branch.over?.id ?? null : idOf(input.parent), moved = parent !== (branch.over?.id ?? null);
    const over = parent === null ? null : find.get(parent);
    if (moved) {
      if (!over) throw new ProblemsError("no_parent", 409);
      if (over === branch || above(over).includes(branch)) throw new ProblemsError("under_itself", 409);
      if (over.level + 1 + depth(branch) > MOST_LEVELS) throw new ProblemsError("too_deep", 409);
    }
    // Everything but the proof: that is what a founder agrees to, or makes their own by changing it.
    const own = name !== branch.name || moved || sorted({ ...detail, proof: [] }) !== sorted({ ...detailOf(branch), proof: [] });
    await client.query(`UPDATE threadflo_hq.problems SET name=$3, detail=$4::jsonb, parent=$5, suggested=suggested AND NOT $6, version=version+1, updated_by=$2, updated_at=clock_timestamp() WHERE id=$1`,
      [branch.id, founder, name, JSON.stringify(detail), parent, own]);
    if (moved && over) {
      await order(client, [...idsOf(over.under), branch.id]);
      if (branch.over) await order(client, idsOf(branch.over.under).filter(id => id !== branch.id));
    }
    return { ok: true, id: branch.id };
  });
}

/** One place up or down among the problems under the same parent. At the end already, nothing changes. */
export async function moveProblem(db: Pool, input: Json) {
  const id = idOf(input.id);
  if (input.to !== "up" && input.to !== "down") throw new ProblemsError("invalid_command");
  return transaction(db, async client => {
    const branch = grow(await problemRows(client)).find.get(id);
    if (!branch) throw new ProblemsError("not_found", 404);
    if (!branch.over) throw new ProblemsError("statement_stays", 409);
    const ids = idsOf(branch.over.under), from = ids.indexOf(id), to = from + (input.to === "up" ? -1 : 1);
    if (to >= 0 && to < ids.length) [ids[from], ids[to]] = [ids[to], ids[from]];
    await order(client, ids);
    return { ok: true, id };
  });
}

/** A founder agrees to suggestions as they were shown: each with the version on screen, so nobody agrees to words they did not see. */
export async function agreeProblems(db: Pool, founder: string, input: Json) {
  if (!Array.isArray(input.items) || !input.items.length || input.items.length > MOST_PROBLEMS) throw new ProblemsError("invalid_command");
  const items = input.items as unknown[];
  return transaction(db, async client => {
    const { find } = grow(await problemRows(client));
    const agreed = items.map(item => { if (!item || typeof item !== "object") throw new ProblemsError("invalid_command"); return shown(find, item as Json); }).filter(branch => branch.suggested);
    if (agreed.length) await client.query(`UPDATE threadflo_hq.problems SET suggested=false, version=version+1, updated_by=$2, updated_at=clock_timestamp() WHERE id=ANY($1::uuid[])`, [idsOf(agreed), founder]);
    return { ok: true, agreed: agreed.length };
  });
}

/** Takes a problem off the page with everything under it. `below` is how many that was when the founder said yes. */
export async function removeProblem(db: Pool, founder: string, input: Json) {
  return transaction(db, async client => {
    const branch = shown(grow(await problemRows(client)).find, input), gone = [branch, ...below(branch)];
    if (!branch.over) throw new ProblemsError("statement_stays", 409);
    if (input.below !== gone.length - 1) throw new ProblemsError("stale", 409);
    await client.query(`UPDATE threadflo_hq.problems SET deleted_at=now(), deleted_by=$2, updated_by=$2, updated_at=clock_timestamp(), version=version+1 WHERE id=ANY($1::uuid[])`, [idsOf(gone), founder]);
    await order(client, idsOf(branch.over.under).filter(id => id !== branch.id));
    return { ok: true, id: branch.id, removed: gone.length };
  });
}

/** Puts a problem back where it was, with what was taken off together with it. */
export async function restoreProblem(db: Pool, founder: string, input: Json) {
  const id = idOf(input.id);
  return transaction(db, async client => {
    const { find } = grow(await problemRows(client));
    if (find.has(id)) return { ok: true, id, restored: 0 };
    // Everything taken off in one step has the same time on it: `now()` is the transaction's own.
    const { rows } = await client.query(`WITH RECURSIVE back AS (
        SELECT id, parent, position, deleted_at FROM threadflo_hq.problems WHERE id=$1 AND deleted_at IS NOT NULL
        UNION SELECT p.id, p.parent, p.position, p.deleted_at FROM threadflo_hq.problems p JOIN back ON p.parent=back.id AND p.deleted_at=back.deleted_at)
      SELECT id, parent, position FROM back`, [id]);
    const root = rows.find(row => row.id === id);
    if (!root) throw new ProblemsError("not_found", 404);
    const over = find.get(root.parent);
    if (!over) throw new ProblemsError("no_parent", 409);
    if (find.size - 1 + rows.length > MOST_PROBLEMS) throw new ProblemsError("too_many", 409);
    await client.query(`UPDATE threadflo_hq.problems SET deleted_at=NULL, deleted_by=NULL, updated_by=$2, updated_at=clock_timestamp(), version=version+1 WHERE id=ANY($1::uuid[])`, [rows.map(row => row.id), founder]);
    const ids = idsOf(over.under);
    ids.splice(Math.min(root.position - 1, ids.length), 0, id);
    await order(client, ids);
    return { ok: true, id, restored: rows.length };
  });
}
