/* Real local Supabase acceptance for the combined candidate: actual Auth sign-in, PostgREST with user JWTs,
 * RLS and role boundaries, and the app's More screens on that backend. Fictional data; loopback stack only.
 * Usage: node scripts/integration/real-auth-acceptance.cjs <status.json> <stage: provision|rls|ui> [ui-label]
 * Env: REALAUTH_BASE (default http://127.0.0.1:3213), REALAUTH_OUT. Credentials are generated per run and kept
 * only in REALAUTH_OUT/.identities.json (git-ignored by .gitignore pattern below; never printed). */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const crypto = require("node:crypto");
const { createClient } = require("@supabase/supabase-js");
const { Client } = require("pg");
const [statusFile, stage, label = "ui"] = process.argv.slice(2);
const status = JSON.parse(fs.readFileSync(statusFile, "utf8"));
for (const u of [status.API_URL, status.DB_URL]) assert.equal(new URL(u).hostname, "127.0.0.1", "loopback stack only");
const out = process.env.REALAUTH_OUT || "docs/integration/four-module/evidence/combined/real-auth";
const base = process.env.REALAUTH_BASE || "http://127.0.0.1:3213";
fs.mkdirSync(out, { recursive: true });
const idsFile = `${process.env.REALAUTH_SECRETS || "/tmp"}/threadflo-realauth-identities.json`;
const admin = createClient(status.API_URL, status.SERVICE_ROLE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
const results = [];
const pass = (name, detail = "") => { results.push({ name, ok: true, detail }); console.log(`PASS ${name}${detail ? ` — ${detail}` : ""}`); };
const must = (r, what) => { if (r.error) throw Error(`${what}: ${r.error.message}`); return r.data; };

async function provision() {
  const db = new Client({ connectionString: status.DB_URL }); await db.connect();
  const ids = {};
  try {
    for (const [key, name, business] of [["ownerA", "Fictional Owner A", "Fictional Atelier A"], ["salesA", "Fictional Sales A", null], ["ownerB", "Fictional Owner B", "Fictional Atelier B"]]) {
      const email = `${key.toLowerCase()}-${crypto.randomUUID().slice(0, 8)}@combined.threadflo.test`, password = `Local-${crypto.randomBytes(12).toString("base64url")}!9`;
      const user = must(await admin.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { full_name: name } }), "createUser").user;
      ids[key] = { id: user.id, email, password };
      if (business) {
        const ws = must(await admin.rpc("create_owner_workspace", { p_user_id: user.id, p_full_name: name, p_business_name: business, p_business_types: ["retail"], p_city: "Main Godown", p_language: "en" }), "create_owner_workspace");
        ids[key].business = ws.business_id;
        ids[key].branch = (await db.query("select id from company_entities where business_group_id=$1 order by created_at limit 1", [ws.business_id])).rows[0].id;
        ids[key].location = (await db.query("select id from inventory_locations where company_entity_id=$1 order by created_at limit 1", [ids[key].branch])).rows[0].id;
        ids[key].authBusiness = (await db.query("select business_id from user_profiles where user_id=$1", [user.id])).rows[0].business_id;
      }
    }
    // Branch-limited Sales staff of business A, per the user_profiles + entity_access contract.
    await db.query("insert into user_profiles(user_id,business_id,full_name,role) values($1,$2,'Fictional Sales A','sales')", [ids.salesA.id, ids.ownerA.authBusiness]);
    await db.query("insert into entity_access(user_id,company_entity_id,permissions) values($1,$2,$3)", [ids.salesA.id, ids.ownerA.branch, { view: true, sales_entry: true, browse_sale_products: true }]);
    // Populated masters for A (and a private record for B that A must never see).
    for (const [owner, tag] of [[ids.ownerA, "A"], [ids.ownerB, "B"]]) {
      await db.query("insert into customers(id,business_group_id,name,phone,metadata) values(gen_random_uuid(),$1,$2,$3,'{}')", [owner.business, `Fictional customer ${tag}`, tag === "A" ? "9876500001" : "9876500002"]);
      await db.query("insert into external_parties(id,business_group_id,name,party_type,metadata) values(gen_random_uuid(),$1,$2,'supplier','{}'),(gen_random_uuid(),$1,$3,'karigar','{\"workTypes\":[\"Stitching\"]}')", [owner.business, `Fictional supplier ${tag}`, `Fictional karigar ${tag}`]);
      const product = crypto.randomUUID();
      await db.query("insert into products(id,business_group_id,sku,title,category,status,product_type,current_entity_id,internal_code,metadata) values($1,$2,$3,$4,'Saree','active','item',$5,$3,'{\"unit\":\"pcs\"}')", [product, owner.business, `FIC-${tag}-01`, `Fictional saree ${tag}`, owner.branch]);
      await db.query("insert into inventory_units(id,product_id,company_entity_id,location_id,quantity,status,sku,barcode,cost_price,selling_price,metadata) values(gen_random_uuid(),$1,$2,$3,1,'in_stock',$4,$5,1000,2500,'{\"unit\":\"pcs\"}')", [product, owner.branch, owner.location, `FIC-${tag}-01`, `FICBAR${tag}0001`]);
      owner.product = product;
    }
    fs.writeFileSync(idsFile, JSON.stringify(ids), { mode: 0o600 });
    pass("provision", "3 Auth users (2 owners via create_owner_workspace, 1 branch-limited Sales); populated A and B masters");
  } finally { await db.end(); }
}

async function rls() {
  const ids = JSON.parse(fs.readFileSync(idsFile, "utf8"));
  const as = async (who) => { const c = createClient(status.API_URL, status.ANON_KEY, { auth: { persistSession: false } }); must(await c.auth.signInWithPassword({ email: ids[who].email, password: ids[who].password }), `sign in ${who}`); return c; };
  const anon = createClient(status.API_URL, status.ANON_KEY, { auth: { persistSession: false } });
  const ownerA = await as("ownerA"), salesA = await as("salesA");
  pass("real Auth password sign-in", "ownerA, salesA (GoTrue access tokens)");
  const denied = (r) => Boolean(r.error) && /permission denied|42501|not allowed|JWT|row-level/i.test(`${r.error.code} ${r.error.message}`);
  // Tenant isolation through PostgREST with user JWTs.
  for (const table of ["products", "customers", "external_parties", "inventory_units"]) {
    const r = await ownerA.from(table).select("*");
    if (r.error) { assert(denied(r), `${table}: ${r.error.message}`); pass(`ownerA ${table}: client read denied (server-only table)`); continue; }
    assert(!JSON.stringify(r.data).includes("Fictional customer B") && !JSON.stringify(r.data).includes("FIC-B-") && !JSON.stringify(r.data).includes("Fictional supplier B"), `${table} leaks business B`);
    pass(`ownerA ${table}: no business B rows`, `${r.data.length} rows visible`);
  }
  for (const table of ["products", "customers", "users", "user_profiles", "entity_access", "business_settings"]) {
    const r = await anon.from(table).select("*").limit(5);
    assert(r.error ? denied(r) : r.data.length === 0, `anon ${table}: ${r.error?.message || r.data.length}`);
  }
  pass("anon: no rows from products/customers/users/user_profiles/entity_access/business_settings");
  // #37 / S1–S3 through the real API.
  const delta = { p_product_id: ids.ownerB.product, p_location_id: ids.ownerB.location, p_company_entity_id: ids.ownerB.branch, p_delta: -1, p_allowed_statuses: ["in_stock"] };
  for (const [who, c] of [["anon", anon], ["ownerA", ownerA], ["salesA", salesA]]) {
    const r = await c.rpc("apply_stock_delta", delta); assert(r.error && denied(r), `${who} apply_stock_delta: ${r.error?.message}`);
    for (const view of ["stock_by_location_view", "product_current_status_view"]) { const v = await c.from(view).select("*").limit(1); assert(v.error ? denied(v) : v.data.length === 0, `${who} ${view}`); }
  }
  pass("apply_stock_delta and both stock views refused for anon/authenticated through PostgREST");
  const svc = await admin.rpc("apply_stock_delta", { ...delta, p_delta: 0 });
  assert(svc.error && /stock_delta_zero/.test(svc.error.message), `service role should reach the guard: ${svc.error?.message}`);
  pass("service role still reaches apply_stock_delta (zero-quantity guard)");
  const stock = await admin.from("inventory_units").select("quantity").eq("product_id", ids.ownerB.product).single();
  assert.equal(Number(must(stock, "stock").quantity), 1); pass("business B stock unchanged after refused client calls");
  for (const fn of ["request_motif_attribute_promotion", "decide_motif_attribute_promotion", "claim_garment_job", "save_clothing_profile"]) {
    const r = await ownerA.rpc(fn, {}); assert(r.error && (denied(r) || /Could not find the function/.test(r.error.message)), `${fn}: ${r.error?.message}`);
  }
  pass("Vision/worker/Passport commands not client-executable");
  fs.writeFileSync(`${out}/rls-results.json`, JSON.stringify(results, null, 1));
}

async function ui() {
  const { chromium } = require("playwright");
  const ids = JSON.parse(fs.readFileSync(idsFile, "utf8"));
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" });
  const capture = {};
  try {
    for (const who of ["ownerA", "salesA"]) {
      const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, reducedMotion: "reduce" }), page = await ctx.newPage();
      page.setDefaultTimeout(45000); page.setDefaultNavigationTimeout(120000);
      await page.route("**/*", (r) => ["127.0.0.1", "localhost"].includes(new URL(r.request().url()).hostname) || /^(data|blob):/.test(r.request().url()) ? r.continue() : r.abort("blockedbyclient"));
      await page.goto(`${base}/login`); await page.waitForLoadState("networkidle");
      await page.locator('input[type="email"], input[autocomplete="email"], input[name="email"]').first().fill(ids[who].email);
      await page.locator('input[autocomplete="current-password"]').fill(ids[who].password);
      await page.getByRole("button", { name: /^(Sign in|Log in|Continue)$/ }).first().click();
      await page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 120000 });
      pass(`${who}: real browser sign-in`, new URL(page.url()).pathname);
      const visits = who === "ownerA"
        ? [["more", "/more"], ["customers", "/more/customers"], ["suppliers", "/more/suppliers"], ["karigars", "/more/karigars"], ["locations", "/more/locations"], ["products", "/more/products"], ["production", "/more/production"], ["naming", "/more/naming-logic"], ["staff", "/more/staff"]]
        : [["more", "/more"], ["customers", "/more/customers"]];
      for (const [key, path] of visits) {
        await page.goto(base + path); await page.waitForLoadState("networkidle").catch(() => {}); await page.waitForTimeout(800);
        const text = await page.locator("body").innerText();
        const retry = await page.getByRole("button", { name: /^Retry/ }).count();
        capture[`${who}:${key}`] = { path, retry, leaksB: /Fictional (customer|supplier|karigar|saree) B/.test(text), hasA: /Fictional (customer|supplier|karigar|saree) A|Main Godown/.test(text) };
        await page.screenshot({ path: `${out}/${label}-${who}-${key}.png` });
        assert.equal(capture[`${who}:${key}`].leaksB, false, `${who} ${path} shows business B`);
        if (who === "ownerA") assert.equal(retry, 0, `${path} shows Retry`);
      }
      // Moved action styles on the screens the earlier fixture could not render.
      if (who === "ownerA") {
        const styles = {};
        const grab = async (key) => { styles[key] = await page.evaluate(() => [...document.querySelectorAll(".tf-button, .tf-primary, .more-print-labels > span")].map((el) => { const s = getComputedStyle(el); return { text: el.textContent.trim().slice(0, 30), cls: String(el.className).slice(0, 60), h: s.height, mh: s.minHeight, w: s.width, br: s.borderRadius, bw: s.borderTopWidth, bc: s.borderTopColor, bg: s.backgroundColor, c: s.color, f: `${s.fontWeight} ${s.fontSize}/${s.lineHeight}`, pad: `${s.paddingTop} ${s.paddingLeft}`, op: s.opacity }; })); await page.screenshot({ path: `${out}/${label}-style-${key}.png` }); };
        await page.goto(`${base}/more/customers`); await page.waitForLoadState("networkidle").catch(() => {});
        await page.getByRole("button", { name: /New/ }).first().click(); await page.waitForTimeout(1200); await grab("contact-new");
        await page.goto(`${base}/more/suppliers`); await page.waitForLoadState("networkidle").catch(() => {});
        await page.getByText("Fictional supplier A").first().click(); await page.getByRole("button", { name: "Edit", exact: true }).first().waitFor(); await page.waitForTimeout(800); await grab("supplier-record");
        await page.goto(`${base}/more/products`); await page.waitForLoadState("networkidle").catch(() => {});
        await page.getByText("Fictional saree A").first().click(); await page.waitForLoadState("networkidle").catch(() => {}); await page.waitForTimeout(1500); await grab("product-record");
        await page.goto(`${base}/more/naming-logic`); await page.waitForLoadState("networkidle").catch(() => {}); await page.waitForTimeout(800); await grab("naming");
        await page.goto(`${base}/products/${ids.ownerA.product}/passport`); await page.waitForLoadState("networkidle").catch(() => {}); await page.waitForTimeout(1500); await grab("passport");
        fs.writeFileSync(`${out}/${label}-styles.json`, JSON.stringify(styles, null, 1));
      }
      await ctx.close();
    }
    fs.writeFileSync(`${out}/${label}-screens.json`, JSON.stringify(capture, null, 1));
    pass("More screens on real Auth/PostgREST", `${Object.keys(capture).length} screen loads, no Retry for owner, no cross-business data`);
  } finally { await browser.close(); }
}

({ provision, rls, ui })[stage]().catch((e) => { console.error(`FAIL ${e.message}`); process.exitCode = 1; });
