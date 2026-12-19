/** Read already-recorded local parity fixtures using the corresponding owner's session. */
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { Client } = require("pg");
const { createClient } = require("@supabase/supabase-js");
const { createServerClient } = require("@supabase/ssr");
const { chromium, expect } = require("@playwright/test");
const { base } = require("./v3-local-owner.cjs");

async function main() {
  const [configFile, output, jobBranch, transferBranch] = process.argv.slice(2);
  assert(configFile && output && jobBranch && transferBranch);
  const config = JSON.parse(await fs.readFile(configFile));
  assert.equal(config.API_URL, "http://127.0.0.1:55721");
  assert.equal(new URL(config.DB_URL).host, "127.0.0.1:55722");
  const admin = createClient(config.API_URL, config.SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const db = new Client({ connectionString: config.DB_URL });
  await db.connect();
  const browser = await chromium.launch();
  const evidence = [];
  try {
    await fs.mkdir(output, { recursive: true });
    for (const [branch, tabs] of [
      [jobBranch, ["orders", "issues"]],
      [transferBranch, ["transfers"]],
    ]) {
      const owner = (
        await db.query(
          "select u.id,u.email,p.business_id from company_entities e join user_profiles p on p.business_id=e.business_group_id and p.role='owner' join auth.users u on u.id=p.user_id where e.id=$1 and u.email like '%@combined.threadflo.test' limit 1",
          [branch],
        )
      ).rows[0];
      assert(
        owner,
        "The selected branch must belong to a fictional local parity owner",
      );
      const link = await admin.auth.admin.generateLink({
        type: "magiclink",
        email: owner.email,
      });
      assert.ifError(link.error);
      const context = await browser.newContext({
        viewport: { width: 390, height: 844 },
        reducedMotion: "reduce",
      });
      try {
        const auth = createServerClient(config.API_URL, config.ANON_KEY, {
          cookies: {
            getAll: async () =>
              (await context.cookies(base)).map(({ name, value }) => ({
                name,
                value,
              })),
            setAll: async (rows) =>
              context.addCookies(
                rows.map(({ name, value }) => ({ name, value, url: base })),
              ),
          },
        });
        const signed = await auth.auth.verifyOtp({
          type: "magiclink",
          token_hash: link.data.properties.hashed_token,
        });
        assert.ifError(signed.error);
        assert.equal(signed.data.user.id, owner.id);
        const me = await context.request.get(base + "/api/auth/me");
        assert.equal((await me.json()).user.businessId, owner.business_id);
        const page = await context.newPage(),
          errors = [],
          writes = [];
        page.on("pageerror", (e) => errors.push(e.message));
        page.on("request", (req) => {
          if (
            req.url().includes("/api/") &&
            ["PUT", "DELETE", "PATCH", "POST"].includes(req.method()) &&
            !req.url().includes("/api/operational/query")
          )
            writes.push(new URL(req.url()).pathname);
        });
        async function capture(node) {
          await page.evaluate(() => document.fonts.ready);
          const file = node.replace(":", "-") + ".png";
          await page.screenshot({
            path: path.join(output, file),
            animations: "disabled",
          });
          const url = new URL(page.url());
          evidence.push({ node, file, route: url.pathname + url.search });
        }
        for (const tab of tabs) {
          const params = new URLSearchParams({ entity: branch, tab });
          const api = await context.request.get(
            base + "/api/workspace/production-records?" + params,
          );
          assert.equal(api.status(), 200);
          const { rows } = await api.json();
          const row = rows.find(
            (x) =>
              x.quantities?.some((l) => l.quantity > 0) &&
              (tab === "issues"
                ? x.worker
                : tab === "transfers"
                  ? x.origin && x.destination
                  : true),
          );
          assert(
            row,
            "Expected a saved " + tab + " document with real row details",
          );
          await page.goto(base + "/more/production?tab=" + tab);
          const link = page
            .getByRole("link")
            .filter({ hasText: row.reference })
            .first();
          await expect(link).toBeVisible({ timeout: 45000 });
          await expect(link).toContainText(
            tab === "issues"
              ? row.worker
              : tab === "transfers"
                ? row.origin + " → " + row.destination
                : row.title,
          );
          await expect(link).toContainText(String(row.quantities[0].quantity));
          await capture(
            {
              orders: "2965:33537",
              issues: "2965:33596",
              transfers: "2965:33664",
            }[tab],
          );
          const search = page.getByRole("textbox").first();
          await search.fill(
            tab === "issues"
              ? row.worker
              : tab === "transfers"
                ? row.destination
                : row.reference,
          );
          await expect(link).toBeVisible();
          await link.click();
          await expect(page).toHaveURL(new RegExp(row.id));
          const outside = await context.request.get(
            base +
              "/api/workspace/production-records?" +
              new URLSearchParams({
                entity: branch === jobBranch ? transferBranch : jobBranch,
                tab,
              }),
          );
          assert([403, 404].includes(outside.status()));
        }
        if (branch === jobBranch) {
          const record = (
            await db.query(
              "select j.workspace->>'worker' worker,r.id receipt,i.id issue from production_jobs j join job_receive_records r on r.job_id=j.id join job_issue_slips i on i.job_id=j.id where j.company_entity_id=$1 order by r.created_at desc limit 1",
              [branch],
            )
          ).rows[0];
          await page.goto(base + "/more/parties/" + record.worker);
          await page.getByRole("button", { name: /Work history/ }).click();
          const receipt = page
            .getByRole("link")
            .filter({
              hasText: "JR/" + record.receipt.replaceAll("-", "").toUpperCase(),
            });
          await expect(receipt).toHaveAttribute(
            "href",
            new RegExp(record.receipt),
            { timeout: 45000 },
          );
          const issue = page
            .locator(".more-record-row")
            .filter({ hasText: "· Issue" })
            .first();
          await expect(issue).toHaveAttribute("href", new RegExp(record.issue));
          await expect(page.getByText("Loading linked work…",{exact:true})).toHaveCount(0);
          await capture("2965:34822");
          await receipt.click();
          await expect(page).toHaveURL(new RegExp(record.receipt));
          await page.goto(base + "/more/parties/" + record.worker + "?view=charges");
          await expect(page.getByRole("heading", { name: "Approved balance", exact: true })).toBeVisible();
          const payment = page.getByRole("link", { name: "Record payment", exact: true });
          await expect(payment).toHaveAttribute("href", "/production?worker=" + record.worker);
          await expect(payment).toBeInViewport();
          await expect(page.getByText("Payments recorded", { exact: true })).toBeVisible();
          await expect(page.getByText("Loading linked work…", {exact:true})).toHaveCount(0);
          await capture("2967:38602");
          await page.getByRole("button", { name: /Work history.*Original issues and receipts/ }).click();
          await expect(receipt).toBeVisible();
        }
        assert.deepEqual(errors, []);
        assert.deepEqual(writes, []);
      } finally {
        await context.close();
      }
    }
    await fs.writeFile(
      path.join(output, "captures.json"),
      JSON.stringify(evidence, null, 2),
    );
    console.log(
      "PASS signed original order quantities, worker and receipt identities, transfer locations, source navigation, cross-branch denial and zero business writes.",
    );
  } finally {
    await browser.close();
    await db.end();
  }
}
main().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
