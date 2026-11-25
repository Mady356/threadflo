import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { Client, Pool } from "pg";
import type { PGlite } from "@electric-sql/pglite";
import { id, retailPurchaseFixture } from "./retail-test-fixture";

type SupplierRequest = {
  id: string;
  name: string;
  phone: string;
  address: string;
  gstin: string;
};

async function main() {
  const input = process.env.THREADFLO_PURCHASE_SUPPLIER_TEST_DATABASE_URL;
  assert(input, "Set the explicit new disposable supplier fixture database URL.");
  const url = new URL(input);
  assert(
    url.hostname === "127.0.0.1" &&
      url.pathname === "/threadflo_purchase_supplier_isolated_20261124",
    "Refusing any database except the guarded loopback supplier fixture.",
  );
  const db = new Client({ connectionString: input });
  const pool = new Pool({
    connectionString: input,
    max: 6,
    application_name: "threadflo_purchase_supplier_races",
    options: "-c statement_timeout=15000 -c lock_timeout=10000",
  });
  await db.connect();
  try {
    assert.equal(
      (await db.query("select 1 from pg_tables where schemaname='public'"))
        .rowCount,
      0,
      "Refusing a nonempty database.",
    );
    await retailPurchaseFixture({
      exec: (sql: string) => db.query(sql),
      query: (sql: string, values: unknown[]) => db.query(sql, values),
    } as unknown as PGlite);
    await db.query("alter table external_parties add column notes text");
    await db.query(
      await readFile(
        "supabase/migrations/20261124072348_purchase_supplier_creation.sql",
        "utf8",
      ),
    );
    await db.query("set statement_timeout='15s'");
    const originalParties = (
      await db.query("select * from external_parties order by id")
    ).rows;
    const base = (name: string, gstin = ""): SupplierRequest => ({
      id: randomUUID(),
      name,
      phone: "9000000000",
      address: "Fictional isolated test address",
      gstin,
    });
    const create = (
      request: SupplierRequest,
      business = id(1),
      group = id(2),
      actor = id(9),
    ) =>
      pool.query(
        "select purchase_create_supplier($1,$2,$3,$4,$5,$6,$7,$8) r",
        [business, group, actor, request.id, request.name, request.phone, request.address, request.gstin],
      );
    assert.equal(
      (await db.query("show transaction_isolation")).rows[0].transaction_isolation,
      "read committed",
    );
    // Hold a successful insert uncommitted so the second transaction must
    // wait on its identity lock, then read the newly committed duplicate.
    const heldWinner = base("Held GST winner", "19CCCCC3333C1Z5");
    const blockedLoser = base("Held GST loser", heldWinner.gstin);
    const held = await pool.connect();
    let waiting: Promise<{ ok: true; result: Awaited<ReturnType<typeof create>> } | { ok: false; error: unknown }> | undefined;
    try {
      await held.query("begin");
      await held.query("select purchase_create_supplier($1,$2,$3,$4,$5,$6,$7,$8) r", [
        id(1), id(2), id(9), heldWinner.id, heldWinner.name, heldWinner.phone, heldWinner.address, heldWinner.gstin,
      ]);
      waiting = create(blockedLoser).then(
        (result) => ({ ok: true as const, result }),
        (error: unknown) => ({ ok: false as const, error }),
      );
      let observedWait = false;
      for (let attempt = 0; attempt < 200 && !observedWait; attempt++) {
        observedWait = Number((await db.query(
          "select count(*) n from pg_stat_activity where datname=current_database() and application_name='threadflo_purchase_supplier_races' and wait_event_type='Lock' and wait_event='advisory'",
        )).rows[0].n) > 0;
        if (!observedWait) await new Promise((resolve) => setTimeout(resolve, 10));
      }
      assert(observedWait, "The second transaction actually waits on the supplier identity advisory lock");
      await held.query("commit");
      const outcome = await waiting;
      assert.equal(outcome.ok, false);
      if (!outcome.ok) assert.match(String(outcome.error), /supplier_duplicate/);
      assert.deepEqual(
        (await db.query("select id from external_parties where id=any($1::uuid[])", [[heldWinner.id, blockedLoser.id]])).rows,
        [{ id: heldWinner.id }],
        "A lock-waiting READ COMMITTED transaction sees the winner's insert and refuses a second supplier",
      );
    } finally {
      await held.query("rollback");
      held.release();
      if (waiting) await waiting;
    }
    async function race(requests: SupplierRequest[], expectedError: RegExp) {
      const outcomes = await Promise.allSettled(requests.map((request) => create(request)));
      assert.equal(outcomes.filter((outcome) => outcome.status === "fulfilled").length, 1);
      assert.equal(outcomes.filter((outcome) => outcome.status === "rejected").length, 1);
      const winnerIndex = outcomes.findIndex((outcome) => outcome.status === "fulfilled");
      const loser = outcomes.find((outcome) => outcome.status === "rejected") as PromiseRejectedResult;
      assert.match(String(loser.reason), expectedError);
      const winner = requests[winnerIndex];
      const result = (outcomes[winnerIndex] as PromiseFulfilledResult<Awaited<ReturnType<typeof create>>>).value.rows[0].r;
      assert.equal(result.id, winner.id);
      assert.equal(
        (await db.query("select id from external_parties where id=any($1::uuid[])", [requests.map((request) => request.id)])).rowCount,
        1,
      );
      assert.deepEqual((await create(winner)).rows[0].r, result);
      return { winner, result };
    }
    await race(
      [base("GST race one", "19AAAAA1111A1Z5"), base("GST race two", "19AAAAA1111A1Z5")],
      /supplier_duplicate/,
    );
    await race(
      [base("Name-only supplier race"), base("NAME-ONLY SUPPLIER RACE")],
      /supplier_duplicate/,
    );
    const exact = base("Exact original request", "19BBBBB2222B1Z5");
    const replays = await Promise.all([create(exact), create(exact), create(exact)]);
    assert.deepEqual(replays[0].rows, replays[1].rows);
    assert.deepEqual(replays[0].rows, replays[2].rows);
    assert.equal(
      (await db.query("select id from external_parties where id=$1", [exact.id])).rowCount,
      1,
    );
    const changed = base("Request race one");
    await race([changed, { ...changed, name: "Request race two" }], /supplier_request_conflict/);
    const historicalId = randomUUID();
    await db.query(
      "insert into external_parties(id,business_group_id,name,party_type,phone,gstin,location,metadata,notes) select $1,business_group_id,name,'manufacturer',phone,gstin,location,metadata,'Fictional historical ambiguity' from external_parties where id=$2",
      [historicalId, exact.id],
    );
    assert.deepEqual((await create(exact)).rows, replays[0].rows);
    await assert.rejects(create({ ...exact, id: randomUUID() }), /supplier_duplicate/);
    await assert.rejects(create({ ...exact, name: "Changed original request" }), /supplier_request_conflict/);
    assert.equal(
      (await db.query("select id from external_parties where id=any($1::uuid[])", [[exact.id, historicalId]])).rowCount,
      2,
      "Historical overlapping supplier/manufacturer rows are preserved, not merged",
    );
    await db.query("insert into businesses values($1)", [id(101)]);
    await db.query("insert into business_groups values($1,$2)", [id(102), id(101)]);
    await db.query("insert into user_profiles values($1,$2,'owner')", [id(109), id(101)]);
    const separate = { ...exact, id: randomUUID() };
    assert.equal((await create(separate, id(101), id(102), id(109))).rows[0].r.id, separate.id);
    await assert.rejects(create({ ...exact, id: randomUUID() }, id(1), id(102), id(9)), /not_authorised/);
    await assert.rejects(create(exact, id(101), id(102), id(109)), /supplier_request_conflict/);
    for (const [index, role] of ["viewer", "inventory", "sales"].entries()) {
      const actor = id(200 + index);
      await db.query("insert into user_profiles values($1,$2,$3)", [actor, id(1), role]);
      await assert.rejects(create(base(`Denied ${role}`), id(1), id(2), actor), /not_authorised/);
    }
    await db.query("insert into user_profiles values($1,$2,'purchase')", [id(210), id(1)]);
    const clerk = base("Authorized Purchase staff");
    assert.equal((await create(clerk, id(1), id(2), id(210))).rows[0].r.id, clerk.id);
    for (const invalid of [
      { ...base("Invalid empty name"), name: " " },
      { ...base("Invalid phone"), phone: "0".repeat(41) },
      { ...base("Invalid address"), address: "x".repeat(1001) },
      { ...base("Invalid GSTIN"), gstin: "not-a-gstin" },
    ]) await assert.rejects(create(invalid), /invalid_supplier/);
    const grants = (await db.query(
      "select p.prosecdef,has_function_privilege('anon',p.oid,'execute') anon,has_function_privilege('authenticated',p.oid,'execute') authenticated,has_function_privilege('service_role',p.oid,'execute') service from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname='purchase_create_supplier'",
    )).rows[0];
    assert.deepEqual(grants, { prosecdef: false, anon: false, authenticated: false, service: true });
    await db.query("set role authenticated");
    try {
      await assert.rejects(
        db.query("select purchase_create_supplier($1,$2,$3,$4,$5,$6,$7,$8)", [id(1), id(2), id(9), randomUUID(), "Denied direct RPC", "", "", ""]),
        /permission denied/,
      );
    } finally {
      await db.query("reset role");
    }
    assert.deepEqual(
      (await db.query("select * from external_parties where id=any($1::uuid[]) order by id", [originalParties.map((party) => party.id)])).rows,
      originalParties,
    );
    for (const table of ["purchase_entries", "inventory_units", "accounting_transactions", "purchase_item_code_map"])
      assert.equal((await db.query(`select 1 from ${table}`)).rowCount, 0);
    console.log("PASS native supplier creation: observed READ COMMITTED advisory-lock wait sees the committed winner; different-UUID GST/name races have one winner; request-UUID races/replay, historical ambiguity, tenant/role denial, invoker-only grants and zero purchase/stock/accounting effects.");
  } finally {
    await pool.end();
    await db.end();
  }
}

void main().catch((error) => { console.error(error); process.exitCode = 1; });
