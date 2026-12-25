/** The Zoho write lock. No network, no database. */
import assert from "node:assert/strict";
import { ZohoBooksClient } from "../lib/integrations/accounting/providers/zoho-books/client";
import { ZOHO_BOOKS_SCOPES, zohoBooksScopes } from "../lib/integrations/accounting/providers/zoho-books/config";
import { buildZohoAuthorizeUrl } from "../lib/integrations/accounting/providers/zoho-books/oauth";
import { splitScopes, writeScopes, zohoWritesUnlocked } from "../lib/integrations/accounting/providers/zoho-books/write-lock";
import { runCloudAccounting } from "../lib/bridge/zoho/worker";

async function main() {
  const originalFetch = global.fetch;
  let calls = 0;
  global.fetch = async () => { calls++; return Response.json({ code: 0 }); };
  const options = { path: "/invoices", organizationId: "100", accessToken: "test-only", apiDomain: "https://www.zohoapis.in" };
  try {
    // Only the exact word unlocks. A near miss must stay locked.
    for (const value of [undefined, "", "off", "0", "1", "true", "ON", "yes"]) {
      if (value === undefined) delete process.env.ZOHO_BOOKS_WRITES; else process.env.ZOHO_BOOKS_WRITES = value;
      assert.equal(zohoWritesUnlocked(), false, String(value));
      const client = new ZohoBooksClient();
      for (const write of [() => client.post({ ...options, body: {} }), () => client.put({ ...options, body: {} }), () => client.delete(options), () => client.request({ ...options, method: "POST" })])
        await assert.rejects(write(), (e: any) => e.code === "writes_locked" && e.retryable === false);
      assert.equal(calls, 0, "a locked write never reaches the network");
    }
    delete process.env.ZOHO_BOOKS_WRITES;
    await new ZohoBooksClient().get(options);
    assert.equal(calls, 1, "reading still works while locked");

    const asked = new URL(buildZohoAuthorizeUrl({ state: "s" })).searchParams.get("scope")!.split(",");
    assert.ok(asked.length > 5 && asked.every((scope) => scope.endsWith(".READ")), "sign-in asks for reading only");
    assert.deepEqual(await runCloudAccounting(5), { processed: 0, completed: 0, blocked: 0, uncertain: 0, locked: true }, "the worker claims nothing");

    process.env.ZOHO_BOOKS_WRITES = "on";
    assert.equal(zohoBooksScopes(), ZOHO_BOOKS_SCOPES);
    await new ZohoBooksClient().post({ ...options, body: {} });
    assert.equal(calls, 2, "unlocked writes are sent once");

    assert.deepEqual(splitScopes("ZohoBooks.bills.READ,ZohoBooks.bills.CREATE ZohoBooks.invoices.READ").length, 3);
    assert.deepEqual(writeScopes(["ZohoBooks.bills.READ", "ZohoBooks.bills.CREATE", "ZohoBooks.fullaccess.all"]), ["ZohoBooks.bills.CREATE", "ZohoBooks.fullaccess.all"]);
    console.log("PASS Zoho write lock: exact unlock value, no write leaves the server, read-only sign-in, worker claims nothing, reading unaffected");
  } finally { global.fetch = originalFetch; delete process.env.ZOHO_BOOKS_WRITES; }
}
main().catch((e) => { console.error(e); process.exitCode = 1; });
