/** Uses two newly provisioned synthetic workspaces on the explicit local fixture. */
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const fs = require("node:fs/promises");
const { createClient } = require("@supabase/supabase-js");
const { expect } = require("@playwright/test");
const { base, assertLocalTestBackend, openLocalOwner, data } = require("./v3-local-owner.cjs");

async function main() {
  const input = process.argv[2];
  assert(input, "Provide the isolated local status file.");
  const config = JSON.parse(await fs.readFile(input));
  assertLocalTestBackend(config);
  const admin = createClient(config.API_URL, config.SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const actors = [];
  async function getWorkspace(context) {
    const response = await context.request.get(base + "/api/workspace/bootstrap");
    assert.equal(response.status(), 200);
    assert.match(response.headers()["cache-control"], /no-store/);
    return response.json();
  }
  try {
    for (const name of ["First", "Second"]) actors.push(await openLocalOwner(input, `Pwa${name}`));
    const [first, second] = actors;
    const [source, destination] = await Promise.all(actors.map(actor => getWorkspace(actor.context)));
    const me = (await (await first.context.request.get(base + "/api/auth/me")).json()).user;
    const destinationAuth = (await (await second.context.request.get(base + "/api/auth/me")).json()).user;
    assert.notEqual(source.business.id, destination.business.id);

    const switchTo = (businessId) => first.context.request.post(base + "/api/team/active", { data: { businessId } });
    assert.equal((await switchTo(destinationAuth.businessId)).status(), 403);
    assert.equal((await switchTo(randomUUID())).status(), 403);
    data(await admin.from("business_memberships").insert({
      business_id: destinationAuth.businessId,
      user_id: me.id,
      role: "owner",
    }));
    try {
      const page = await first.context.newPage();
      await page.goto(base + "/more/settings/install");
      await expect(page.getByRole("heading", { name: "Install threadflo", exact: true })).toBeVisible();
      await page.evaluate(() => localStorage.setItem("threadflo:cache:v1:legacy-business", "fixture"));
      assert.equal((await switchTo(destinationAuth.businessId)).status(), 200);
      await page.goto(base + "/more/settings/install");
      await expect(page.getByRole("heading", { name: "Install threadflo", exact: true })).toBeVisible();
      const switched = await getWorkspace(first.context);
      assert.equal(switched.user.id, source.user.id);
      assert.equal(switched.business.id, destination.business.id);
      assert.ok(!switched.entities.some(entity => source.entities.some(old => old.id === entity.id)));
      assert.equal(await page.evaluate(() => localStorage.getItem("threadflo:cache:v1:legacy-business")), null);
    } finally {
      await switchTo(me.businessId);
      data(await admin.from("business_memberships").delete().eq("business_id", destinationAuth.businessId).eq("user_id", me.id));
    }
    console.log("PASS one signed-in synthetic user switched organizations; unauthorized switches, previous entity access and stale read cache were rejected.");
  } finally {
    for (const actor of actors) await actor.browser.close();
  }
}

main().catch(error => { console.error("Business-switch fixture failed", error.name, error.stack?.split("\n").find(line => line.includes("final-business-switch.cjs"))); process.exitCode = 1; });
