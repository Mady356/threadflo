import assert from "node:assert/strict";
import { verifyBrowserSession } from "../lib/auth/verify-browser-session";

const session = (token: string, id = "user-a") => ({ data: { session: { access_token: token, user: { id } } }, error: null });
const absent = { data: { session: null }, error: null };

async function main() {
  let refreshes = 0;
  const tokens: string[] = [];
  const auth = {
    getSession: async () => session("old"),
    refreshSession: async () => { refreshes++; return session("new"); },
  };
  const recovered = await verifyBrowserSession(auth, async token => {
    tokens.push(token);
    return new Response(null, { status: token === "old" ? 401 : 200 });
  });
  assert.equal(recovered?.status, 200);
  assert.deepEqual(tokens, ["old", "new"]);
  assert.equal(refreshes, 1);

  for (const status of [200, 403, 429, 503]) {
    refreshes = 0;
    assert.equal((await verifyBrowserSession(auth, async () => new Response(null, { status })))?.status, status);
    assert.equal(refreshes, 0, "Do not refresh on denial, outages, or valid responses");
  }
  refreshes = 0;
  assert.equal((await verifyBrowserSession(auth, async () => new Response(null, { status: 401 })))?.status, 401);
  assert.equal(refreshes, 1, "Persistent rejection must not create a retry loop");
  let reads = 0;
  refreshes = 0;
  assert.equal((await verifyBrowserSession({ ...auth, getSession: async () => session(++reads === 1 ? "old" : "rotated") }, async token =>
    new Response(null, { status: token === "rotated" ? 200 : 401 })))?.status, 200);
  assert.equal(refreshes, 0, "Reuse another tab's refresh");
  assert.equal(await verifyBrowserSession({ ...auth, getSession: async () => absent }, async () => assert.fail("No request after logout")), null);
  assert.equal(await verifyBrowserSession({ ...auth, refreshSession: async () => ({ ...absent, error: { status: 400 } }) }, async () => new Response(null, { status: 401 })), null);
  await assert.rejects(() => verifyBrowserSession({ ...auth, refreshSession: async () => ({ ...absent, error: { status: 503 } }) }, async () => new Response(null, { status: 401 })));
  reads = 0;
  await assert.rejects(() => verifyBrowserSession({ ...auth, getSession: async () => session("old", ++reads === 1 ? "user-a" : "user-b") }, async () => new Response(null, { status: 401 })), /Account changed/);
  console.log("PASS session recovery: refresh/retry, concurrent rotation, logout, revocation, outages, account changes, bounded retries");
}
void main().catch(error => { console.error(error); process.exitCode = 1; });
