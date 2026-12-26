// The start-from-files route with the switch off and on. Sign-in and the database are stand-ins that record every call.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test, { mock } from "node:test";
import { pathToFileURL } from "node:url";
import { AuthError } from "../lib/server/auth";

const root = pathToFileURL(process.cwd() + "/").href;
const id = (n: number) => `40000000-0000-4000-8000-0000000000${String(n).padStart(2, "0")}`;
const ownBranch = id(20), otherBusinessBranch = id(21);
const owner = { userId: id(1), businessId: id(2), businessGroupId: id(3), role: "owner", isDemo: true };
let signedIn: typeof owner | null = owner;
const calls: { name: string; args: Record<string, unknown> }[] = [];
const never = (name: string) => () => { calls.push({ name, args: {} }); throw Error(name + " must not be reached"); };

mock.module(new URL("lib/server/operational/authz.ts", root).href, { namedExports: {
  // Signing in is not counted as a database call here; everything after it is.
  requireOperationalActor: async () => { if (!signedIn) throw new AuthError("Sign in again.", 401); return signedIn; },
  assertOperationRole: never("assertOperationRole"), idempotencyReplayDecision: never("idempotencyReplayDecision"), hashPayload: never("hashPayload"),
  beginIdempotency: never("beginIdempotency"), commitIdempotency: never("commitIdempotency"), failIdempotency: never("failIdempotency"), logOperationalFailure: never("logOperationalFailure"),
} });
mock.module(new URL("lib/supabase/admin.ts", root).href, { namedExports: {
  hasSupabaseAdminClient: () => true,
  createSupabaseAdminClient: () => ({
    from: never("from"), storage: { from: never("storage.from") },
    rpc: async (name: string, args: Record<string, unknown>) => {
      calls.push({ name, args });
      // The database's own scope check: a branch of another business is refused.
      if (args.p_entity !== ownBranch || args.p_group !== owner.businessGroupId) return { data: null, error: { code: "42501", message: "merchant_csv_scope_denied" } };
      return { data: null, error: null };
    },
  }),
} });

const file = new TextEncoder().encode('"Item Name","Item Code","Qty"\r\n"Cotton Kurta Blue","KUR-1","4"\r\n');
async function post(options: { entity?: string; kind?: string; body?: Uint8Array; origin?: string; choices?: object } = {}) {
  const { POST } = await import("../app/api/workspace/start-from-files/route");
  calls.length = 0;
  let read = 0;
  const bytes = options.body ?? file;
  const body = new ReadableStream<Uint8Array>({ pull(controller) { read++; controller.enqueue(bytes); controller.close(); } }, { highWaterMark: 0 });
  const url = "https://shop.invalid/api/workspace/start-from-files?" + new URLSearchParams({
    entity: options.entity ?? ownBranch, kind: options.kind ?? "items", ...(options.choices ? { choices: JSON.stringify(options.choices) } : {}),
  });
  const logged: unknown[][] = [];
  const realWarn = console.warn, realLog = console.log, realError = console.error;
  console.warn = console.log = console.error = (...args: unknown[]) => { logged.push(args); };
  try {
    const response = await POST(new Request(url, { method: "POST", body, headers: options.origin ? { origin: options.origin } : {}, duplex: "half" } as RequestInit));
    return { status: response.status, cache: response.headers.get("cache-control"), body: await response.json(), calls: calls.map(call => call.name), read, logged };
  } finally { console.warn = realWarn; console.log = realLog; console.error = realError; }
}
const withSwitch = async <T>(value: string | undefined, work: () => Promise<T>) => {
  const before = process.env.THREADFLO_START_FROM_FILES;
  if (value === undefined) delete process.env.THREADFLO_START_FROM_FILES; else process.env.THREADFLO_START_FROM_FILES = value;
  signedIn = owner;
  try { return await work(); } finally { if (before === undefined) delete process.env.THREADFLO_START_FROM_FILES; else process.env.THREADFLO_START_FROM_FILES = before; }
};

test("off (the default): 404, nobody is signed in, the file is not read and the database is not reached", async () => {
  for (const value of [undefined, "", "0", "true"]) await withSwitch(value, async () => {
    const result = await post();
    assert.equal(result.status, 404, String(value));
    assert.deepEqual(result.body, { error: "Not found" });
    assert.deepEqual(result.calls, []);
    assert.equal(result.read, 0);
    assert.equal(result.cache, "private, no-store");
  });
});

test("on: a signed-out request, a role that is not owner or admin, and another business's branch are refused before the file is read", async () => {
  await withSwitch("1", async () => {
    signedIn = null;
    const signedOut = await post();
    assert.deepEqual([signedOut.status, signedOut.calls, signedOut.read], [401, [], 0]);

    for (const role of ["manager", "sales", "purchase", "inventory", "production"]) {
      signedIn = { ...owner, role };
      const staff = await post();
      assert.deepEqual([staff.status, staff.body.error, staff.calls, staff.read], [403, "Import and export require an administrator.", [], 0], role);
    }

    signedIn = { ...owner, role: "admin" };
    const elsewhere = await post({ entity: otherBusinessBranch });
    assert.deepEqual([elsewhere.status, elsewhere.body.error, elsewhere.read], [403, "Import or export is not permitted in this branch.", 0]);
    assert.deepEqual(elsewhere.calls, ["merchant_csv_read"]);
    assert.equal(elsewhere.cache, "private, no-store");

    signedIn = owner;
    assert.deepEqual([(await post({ entity: "not-a-branch" })).status, (await post({ kind: "orders" })).status], [400, 400]);
    const crossSite = await post({ origin: "https://elsewhere.invalid" });
    assert.deepEqual([crossSite.status, crossSite.calls, crossSite.read], [403, [], 0]);
    const badChoices = await post({ choices: { columns: { Name: "x" } } });
    assert.deepEqual([badChoices.status, badChoices.calls, badChoices.read], [400, [], 0]);
  });
});

test("on: an owner or admin gets the CSV back; the only database call is the importer's read-only scope check", async () => {
  await withSwitch("1", async () => {
    for (const role of ["owner", "admin"]) {
      signedIn = { ...owner, role };
      const result = await post();
      assert.equal(result.status, 200, role);
      assert.equal(result.cache, "private, no-store");
      assert.deepEqual(result.calls, ["merchant_csv_read"]);
      assert.equal(result.body.counts.ready, 1);
      assert.match(result.body.parts[0].csv, /"Cotton Kurta Blue","KUR-1"/);
      assert.deepEqual(result.body.notImported, ["“Qty”: quantities are not imported. Stock is counted separately."]);
      assert.deepEqual(result.logged, []);
    }
    // The scope check asks for a saved import under a fresh ID each time, for this list and branch, and reads nothing back.
    const args = calls[0].args;
    assert.deepEqual([args.p_business, args.p_group, args.p_entity, args.p_actor, args.p_kind, args.p_corrections], [owner.businessId, owner.businessGroupId, ownBranch, owner.userId, "items", false]);
    assert.match(String(args.p_id), /^[0-9a-f-]{36}$/);
    const migration = readFileSync("supabase/migrations/20261206235247_merchant_master_csv.sql", "utf8");
    assert.match(migration, /create function public\.merchant_csv_read\([^)]*\)\s*returns jsonb language plpgsql stable /);

    const chosen = await post({ kind: "supplier", choices: { columns: { Name: 0, Notes: 1 } } });
    assert.equal(chosen.status, 200);
    assert.match(chosen.body.parts[0].csv, /"Cotton Kurta Blue","","","","","KUR-1"/);
  });
});

test("on: a file that cannot be used is refused in plain words, and nothing about it is logged", async () => {
  await withSwitch("1", async () => {
    const big = await post({ body: new Uint8Array(2_000_001).fill(65) });
    assert.deepEqual([big.status, big.body.error], [413, "Choose a file up to 2 MB."]);
    const picture = await post({ body: new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]) });
    assert.deepEqual([picture.status, picture.body.error], [415, "Choose an Excel (.xlsx) or CSV file."]);
    const old = await post({ body: new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0, 0, 0, 0]) });
    assert.deepEqual([old.status, old.body.error], [415, "This is an old Excel file (.xls). Save it as .xlsx or CSV and choose it again."]);
    for (const result of [big, picture, old]) {
      assert.deepEqual(result.calls, ["merchant_csv_read"]);
      assert.deepEqual(result.logged, []);
    }
  });
});

test("the route is POST only, writes nothing and logs an error class only", () => {
  const route = readFileSync("app/api/workspace/start-from-files/route.ts", "utf8");
  assert.deepEqual([...route.matchAll(/export (?:async function|const) (GET|POST|PUT|PATCH|DELETE)\b/g)].map(match => match[1]), ["POST"]);
  assert.doesNotMatch(route, /supabase|\.rpc\(|\.from\(|insert|upsert|writeFile/i);
  assert.equal(route.match(/console\./g)?.length, 1);
  assert.match(route, /console\.warn\("Start from files could not read a file", \{ error: error instanceof Error \? error\.constructor\.name : "unknown" \}\)/);
  // The switch is checked before anything else in the handler.
  const handler = route.slice(route.indexOf("export async function POST"));
  assert.ok(handler.indexOf("startFromFilesOn()") < handler.indexOf("request.url"));
  assert.ok(readFileSync("lib/living-map/atlas-routes.json", "utf8").includes('"app/api/workspace/start-from-files/route.ts"'));
});
