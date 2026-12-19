/** Page images of a confirmed invoice from the running app (intended for
 * `next start`), read as the user who issued it; a signed-out read is refused.
 * Isolated local stack only: run after v3-invoice-payment-reviews.cjs
 * --checkout-only. That fictional user's password is replaced for sign-in. */
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const { randomBytes } = require("node:crypto");
const { Client } = require("pg");
const { chromium } = require("@playwright/test");
const { createClient } = require("@supabase/supabase-js");
const { createServerClient } = require("@supabase/ssr");
const { base, data, assertLocalTestBackend } = require("./v3-local-owner.cjs");

async function main() {
  const [statusFile, output] = process.argv.slice(2);
  assert(statusFile && output, "Supply the isolated Supabase status and output directory");
  const config = JSON.parse(await fs.readFile(statusFile));
  assertLocalTestBackend(config);
  const db = new Client({ connectionString: config.DB_URL });
  const browser = await chromium.launch();
  try {
    await db.connect();
    const { rows: [visit] } = await db.query(
      "select id, created_by from sales_visits where status='confirmed' and sale_id is not null order by updated_at desc limit 1",
    );
    assert(visit?.created_by, "No confirmed invoice: run the authenticated checkout first");
    const admin = createClient(config.API_URL, config.SERVICE_ROLE_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const password = randomBytes(24).toString("base64url");
    const { user } = data(await admin.auth.admin.updateUserById(visit.created_by, { password }));
    const context = await browser.newContext();
    const auth = createServerClient(config.API_URL, config.ANON_KEY, {
      cookies: {
        getAll: async () => (await context.cookies(base)).map(({ name, value }) => ({ name, value })),
        setAll: async (rows) => context.addCookies(rows.map(({ name, value }) => ({ name, value, url: base }))),
      },
    });
    data(await auth.auth.signInWithPassword({ email: user.email, password }));

    const path = `/api/sales/visits/${visit.id}/invoice/pages`;
    const response = await context.request.get(base + path);
    const body = await response.json();
    assert.equal(response.status(), 200, JSON.stringify(body));
    assert.match(response.headers()["cache-control"] || "", /no-store/);
    assert(body.pages.length >= 1);
    for (const page of body.pages) {
      assert.equal(page.type, "image/png");
      assert.equal(Buffer.from(page.data, "base64").subarray(1, 4).toString(), "PNG");
    }
    await fs.mkdir(output, { recursive: true });
    await fs.writeFile(output + "/invoice-page-1.png", Buffer.from(body.pages[0].data, "base64"));

    const anonymous = await browser.newContext();
    try {
      const refused = await anonymous.request.get(base + path, { maxRedirects: 0 });
      assert([401, 403, 307].includes(refused.status()), "Signed-out read returned " + refused.status());
      assert(!(await refused.text()).includes('"pages"'), "Signed-out read must not return page images");
    } finally {
      await anonymous.close();
    }
    console.log(`PASS invoice pages on ${base}: ${body.pages.length} PNG page(s) (${body.pages.map((p) => p.name).join(", ")}); signed-out read refused`);
  } finally {
    await db.end();
    await browser.close();
  }
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
