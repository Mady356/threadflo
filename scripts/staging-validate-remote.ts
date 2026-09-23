/**
 * Live Supabase staging validator.
 * Requires staging project credentials in env (never production):
 *   SATVASEEKR_APP_ENV=staging
 *   NEXT_PUBLIC_SUPABASE_URL=
 *   NEXT_PUBLIC_SUPABASE_ANON_KEY=
 *   SUPABASE_SERVICE_ROLE_KEY=
 *   SATVASEEKR_EXPECTED_DB_HINT=staging   (or project ref substring)
 *
 * Optionally apply migrations via DATABASE_URL (postgres connection string).
 *
 * Creates two isolated staging businesses, verifies RLS via anon client JWT,
 * and exercises /api/operational/mutate + query against a running Next server
 * when STAGING_BASE_URL is set.
 *
 * Run: npm run test:staging-remote
 */
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";


function loadStagingEnv() {
  const candidates = [".env.local.staging", "env.local.staging"];
  for (const file of candidates) {
    try {
      const raw = readFileSync(path.join(process.cwd(), file), "utf8");
      for (const line of raw.split("\n")) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith("#") || !trimmed.includes("=")) continue;
        const eq = trimmed.indexOf("=");
        const key = trimmed.slice(0, eq).trim();
        let value = trimmed.slice(eq + 1).trim();
        if ((value.startsWith("\"") && value.endsWith("\"")) || (value.startsWith("'") && value.endsWith("'"))) {
          value = value.slice(1, -1);
        }
        // Fix accidental leading character before eyJ on JWT keys
        if ((key.includes("KEY") || key.includes("ANON")) && value.includes("eyJ") && !value.startsWith("eyJ")) {
          value = value.slice(value.indexOf("eyJ"));
        }
        if (!process.env[key]) process.env[key] = value;
      }
      // Prefer JWT ref over mistyped URL host
      const url = process.env.NEXT_PUBLIC_SUPABASE_URL || "";
      const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || "";
      if (anon.startsWith("eyJ")) {
        try {
          const payload = JSON.parse(Buffer.from(anon.split(".")[1]!.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8"));
          const ref = String(payload.ref || "");
          if (ref && url && !url.includes(ref)) {
            process.env.NEXT_PUBLIC_SUPABASE_URL = `https://${ref}.supabase.co`;
          }
          if (ref && (!process.env.SATVASEEKR_EXPECTED_DB_HINT || process.env.SATVASEEKR_EXPECTED_DB_HINT === "YOUR_STAGING_PROJECT_REF")) {
            process.env.SATVASEEKR_EXPECTED_DB_HINT = ref;
          }
        } catch {
          /* ignore */
        }
      }
      return file;
    } catch {
      /* try next */
    }
  }
  return null;
}

type Result = { name: string; ok: boolean; detail?: string };

function env(name: string) {
  return process.env[name]?.trim() || "";
}

function requiredConfig(): { ok: true; url: string; anon: string; service: string } | { ok: false; missing: string[] } {
  const url = env("NEXT_PUBLIC_SUPABASE_URL");
  const anon = env("NEXT_PUBLIC_SUPABASE_ANON_KEY");
  const service = env("SUPABASE_SERVICE_ROLE_KEY");
  const missing = [
    !url && "NEXT_PUBLIC_SUPABASE_URL",
    !anon && "NEXT_PUBLIC_SUPABASE_ANON_KEY",
    !service && "SUPABASE_SERVICE_ROLE_KEY",
  ].filter(Boolean) as string[];
  if (missing.length) return { ok: false, missing };
  return { ok: true, url, anon, service };
}

function assertStagingSafety(url: string) {
  const appEnv = env("SATVASEEKR_APP_ENV") || env("NEXT_PUBLIC_SATVASEEKR_APP_ENV");
  const hint = env("SATVASEEKR_EXPECTED_DB_HINT").toLowerCase();
  const lower = url.toLowerCase();
  const problems: string[] = [];
  if (appEnv && appEnv !== "staging" && appEnv !== "development") {
    problems.push(`SATVASEEKR_APP_ENV=${appEnv} (expected staging|development)`);
  }
  if (hint && !lower.includes(hint)) {
    problems.push(`URL does not contain SATVASEEKR_EXPECTED_DB_HINT=${hint}`);
  }
  if (lower.includes("prod") && !hint.includes("staging")) {
    problems.push("URL looks production-like; refuse without explicit staging hint");
  }
  return problems;
}

async function ensureMigrationMarker(admin: SupabaseClient) {
  const { error } = await admin.from("business_groups").select("id").limit(1);
  if (error) throw new Error(`business_groups unreachable: ${error.message}`);
  const { error: idemErr } = await admin.from("operational_idempotency_keys").select("id").limit(1);
  if (idemErr) throw new Error(`012 not applied? operational_idempotency_keys: ${idemErr.message}`);
  const { error: demoErr } = await admin.from("demo_operational_snapshots").select("id").limit(1);
  if (demoErr) throw new Error(`013 not applied? demo_operational_snapshots: ${demoErr.message}`);
}

async function main() {
  const loadedEnv = loadStagingEnv();
  if (loadedEnv) console.log(`loaded_env=${loadedEnv}`);
  const results: Result[] = [];
  const push = (name: string, ok: boolean, detail?: string) => {
    results.push({ name, ok, detail });
    console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`);
  };

  const cfg = requiredConfig();
  if (!cfg.ok) {
    console.log(JSON.stringify({
      ok: false,
      blocked: true,
      reason: "missing_staging_credentials",
      missing: cfg.missing,
      migrationsOnDisk: readdirSync(path.join(process.cwd(), "supabase/migrations"))
        .filter((f) => /^\d{3}_/.test(f))
        .sort(),
      nextSteps: [
        "Create a dedicated Supabase project named satvaseekr-staging (not production).",
        "Apply migrations 001–014 via Supabase SQL editor or `psql $DATABASE_URL -f ...` (auth stub not needed on real Supabase).",
        "Set staging env vars in .env.local.staging (do not overwrite production).",
        "Re-run: npm run test:staging-remote",
      ],
    }, null, 2));
    process.exit(2);
  }

  const safety = assertStagingSafety(cfg.url);
  if (safety.length) {
    console.log(JSON.stringify({ ok: false, blocked: true, reason: "safety_guard", problems: safety }, null, 2));
    process.exit(2);
  }

  const admin = createClient(cfg.url, cfg.service, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  try {
    await ensureMigrationMarker(admin);
    push("migrations 012+013 present", true);
  } catch (error) {
    push("migrations 012+013 present", false, error instanceof Error ? error.message : String(error));
    console.log(JSON.stringify({ ok: false, results }, null, 2));
    process.exit(1);
  }

  // Probe 014 columns
  const { error: unitErr } = await admin.from("inventory_units").select("id, quantity, barcode, location_id").limit(1);
  push("014 inventory_units columns", !unitErr, unitErr?.message);

  const stamp = Date.now();
  const emailA = `staging-a-${stamp}@example.com`;
  const emailB = `staging-b-${stamp}@example.com`;
  const password = `StagingTest-${stamp}!`;

  const createUser = async (email: string) => {
    const { data, error } = await admin.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
    });
    if (error || !data.user) throw new Error(error?.message || "createUser failed");
    return data.user.id;
  };

  let userA = "";
  let userB = "";
  let bizA = "";
  let bizB = "";
  try {
    userA = await createUser(emailA);
    userB = await createUser(emailB);

    const { data: bA, error: eA } = await admin.from("businesses").insert({ name: `Staging A ${stamp}` }).select("id").single();
    const { data: bB, error: eB } = await admin.from("businesses").insert({ name: `Staging B ${stamp}` }).select("id").single();
    if (eA || eB || !bA || !bB) throw new Error(eA?.message || eB?.message || "business insert failed");
    bizA = bA.id as string;
    bizB = bB.id as string;

    const { error: pErr } = await admin.from("user_profiles").insert([
      { user_id: userA, business_id: bizA, full_name: "Staging Owner A", role: "owner" },
      { user_id: userB, business_id: bizB, full_name: "Staging Owner B", role: "owner" },
    ]);
    if (pErr) throw new Error(pErr.message);

    const { error: gErr } = await admin.from("business_groups").insert([
      { id: bizA, name: `Staging A ${stamp}`, auth_business_id: bizA, is_demo: false },
      { id: bizB, name: `Staging B ${stamp}`, auth_business_id: bizB, is_demo: false },
    ]);
    if (gErr) throw new Error(gErr.message);

    const { data: ents, error: entErr } = await admin.from("company_entities").insert([
      { name: "A Entity", business_group_id: bizA },
      { name: "B Entity", business_group_id: bizB },
    ]).select("id, business_group_id");
    if (entErr || !ents?.length) throw new Error(entErr?.message || "entities failed");
    const entityA = ents.find((e) => e.business_group_id === bizA)!.id as string;
    const entityB = ents.find((e) => e.business_group_id === bizB)!.id as string;

    const { data: locs, error: locErr } = await admin.from("inventory_locations").insert([
      { name: "A Loc", company_entity_id: entityA, business_group_id: bizA },
      { name: "A Loc 2", company_entity_id: entityA, business_group_id: bizA },
      { name: "B Loc", company_entity_id: entityB, business_group_id: bizB },
    ]).select("id, business_group_id, name");
    if (locErr || !locs?.length) throw new Error(locErr?.message || "locations failed");
    const locA = locs.find((l) => l.business_group_id === bizA && l.name === "A Loc")!.id as string;
    const locA2 = locs.find((l) => l.business_group_id === bizA && l.name === "A Loc 2")!.id as string;

    const { data: products, error: prodErr } = await admin.from("products").insert([
      { title: "A Product", product_type: "finished", status: "active", business_group_id: bizA },
      { title: "B Product", product_type: "finished", status: "active", business_group_id: bizB },
    ]).select("id, business_group_id");
    if (prodErr || !products?.length) throw new Error(prodErr?.message || "products failed");
    const productA = products.find((p) => p.business_group_id === bizA)!.id as string;
    const productB = products.find((p) => p.business_group_id === bizB)!.id as string;

    await admin.from("inventory_units").insert([
      {
        product_id: productA,
        company_entity_id: entityA,
        location_id: locA,
        sku: "A-1",
        barcode: "A-1",
        quantity: 5,
        status: "in_stock",
        cost_price: 10,
        metadata: {},
      },
    ]);

    push("seed two staging businesses", true);

    // Auth as A via password
    const anonA = createClient(cfg.url, cfg.anon, { auth: { persistSession: false, autoRefreshToken: false } });
    const { error: signA } = await anonA.auth.signInWithPassword({ email: emailA, password });
    if (signA) throw new Error(signA.message);

    const { data: ownProducts, error: ownErr } = await anonA.from("products").select("id, business_group_id");
    push("A authenticated read products", !ownErr && (ownProducts || []).every((p) => p.business_group_id === bizA), ownErr?.message);
    push("A does not see B products", !(ownProducts || []).some((p) => p.id === productB));

    const { data: forged, error: forgeErr } = await anonA.from("products").insert({
      title: "Forged",
      product_type: "finished",
      status: "active",
      business_group_id: bizB,
    }).select("id");
    push("A direct insert into B blocked", Boolean(forgeErr) || !forged?.length, forgeErr?.message || "unexpected insert");

    // Service mutation via RPC
    const { error: rpcErr } = await admin.rpc("apply_stock_delta", {
      p_product_id: productA,
      p_location_id: locA,
      p_company_entity_id: entityA,
      p_delta: -1,
      p_allowed_statuses: ["in_stock"],
      p_target_status: "sold",
      p_target_location_id: locA,
      p_sku: "A-1",
      p_barcode: "A-1",
      p_cost_price: 10,
    });
    push("service-role apply_stock_delta", !rpcErr, rpcErr?.message);

    const base = env("STAGING_BASE_URL");
    if (base) {
      const root = base.replace(/\/$/, "");
      const session = (await anonA.auth.getSession()).data.session;
      if (!session?.access_token) throw new Error("missing access token for HTTP tests");
      const authHeaders: Record<string, string> = {
        "content-type": "application/json",
        Authorization: `Bearer ${session.access_token}`,
      };

      const http = async (
        method: string,
        path: string,
        opts?: { headers?: Record<string, string>; body?: unknown },
      ) => {
        try {
          const res = await fetch(`${root}${path}`, {
            method,
            headers: opts?.headers || { "content-type": "application/json" },
            body: opts?.body === undefined ? undefined : JSON.stringify(opts.body),
          });
          const text = await res.text();
          let json: Record<string, unknown> | null = null;
          try {
            json = text ? (JSON.parse(text) as Record<string, unknown>) : null;
          } catch {
            json = null;
          }
          return { status: res.status, json, text: text.slice(0, 300) };
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          throw new Error(`${method} ${path}: ${message}`);
        }
      };

      const unauthMutate = await http("POST", "/api/operational/mutate", {
        body: {
          operation: "godown_transfer",
          idempotencyKey: `unauth-${stamp}`,
          payload: { product_id: productA, from_location_id: locA, to_location_id: locA2, company_entity_id: entityA, quantity: 1 },
        },
      });
      push("HTTP mutate unauthenticated → 401", unauthMutate.status === 401, `status=${unauthMutate.status} body=${unauthMutate.text}`);

      const forgedMutate = await http("POST", "/api/operational/mutate", {
        headers: authHeaders,
        body: {
          operation: "godown_transfer",
          idempotencyKey: `forged-${stamp}`,
          claimedBusinessId: bizB,
          payload: { product_id: productA, from_location_id: locA, to_location_id: locA2, company_entity_id: entityA, quantity: 1 },
        },
      });
      push("HTTP mutate forged business → 403", forgedMutate.status === 403, `status=${forgedMutate.status} body=${forgedMutate.text}`);

      const okMutate = await http("POST", "/api/operational/mutate", {
        headers: authHeaders,
        body: {
          operation: "godown_transfer",
          idempotencyKey: `ok-transfer-${stamp}`,
          claimedBusinessId: bizA,
          payload: { product_id: productA, from_location_id: locA, to_location_id: locA2, company_entity_id: entityA, quantity: 1 },
        },
      });
      push("HTTP mutate authorized transfer → 200", okMutate.status === 200 && okMutate.json?.ok === true, `status=${okMutate.status} body=${okMutate.text}`);

      const unauthQuery = await http("GET", "/api/operational/query");
      push("HTTP query unauthenticated → 401", unauthQuery.status === 401, `status=${unauthQuery.status} body=${unauthQuery.text}`);

      const forgedQuery = await http("GET", `/api/operational/query?businessId=${bizB}`, { headers: authHeaders });
      push("HTTP query forged business → 403", forgedQuery.status === 403, `status=${forgedQuery.status} body=${forgedQuery.text}`);

      const okQuery = await http("GET", "/api/operational/query", { headers: authHeaders });
      const qData = (okQuery.json?.data || null) as { products?: { id: string }[]; inventoryUnits?: unknown[] } | null;
      const seesOwn = Boolean(qData?.products?.some((p) => p.id === productA));
      const seesOther = Boolean(qData?.products?.some((p) => p.id === productB));
      push(
        "HTTP query authenticated → 200 own data only",
        okQuery.status === 200 && okQuery.json?.ok === true && seesOwn && !seesOther,
        `status=${okQuery.status} seesOwn=${seesOwn} seesOther=${seesOther} body=${okQuery.text}`,
      );

      // Replenish stock for full lifecycle (prior transfer/RPC may have consumed units).
      await admin.from("inventory_units").insert({
        product_id: productA,
        company_entity_id: entityA,
        location_id: locA,
        sku: `A-life-${stamp}`,
        barcode: `A-life-${stamp}`,
        quantity: 20,
        status: "in_stock",
        cost_price: 10,
        metadata: {},
      });

      const life = async (operation: string, payload: Record<string, unknown>, key: string) => {
        const res = await http("POST", "/api/operational/mutate", {
          headers: authHeaders,
          body: { operation, idempotencyKey: key, claimedBusinessId: bizA, payload },
        });
        return res;
      };

      const purchaseLife = await life("purchase_inward", {
        company_entity_id: entityA,
        invoice_number: `INV-LIFE-${stamp}`,
        invoice_date: new Date().toISOString().slice(0, 10),
        total: 1000,
        lines: [{ product_id: productA, location_id: locA, quantity: 10, rate: 100, unit: "pcs" }],
      }, `life-purchase-${stamp}`);
      push("lifecycle purchase_inward → 200", purchaseLife.status === 200 && purchaseLife.json?.ok === true, purchaseLife.text);

      const transferLife = await life("godown_transfer", {
        product_id: productA,
        from_location_id: locA,
        to_location_id: locA2,
        company_entity_id: entityA,
        quantity: 4,
        reason: `life-transfer-${stamp}`,
      }, `life-transfer-${stamp}`);
      push("lifecycle godown_transfer → 200", transferLife.status === 200 && transferLife.json?.ok === true, transferLife.text);

      const issueLife = await life("job_issue", {
        product_id: productA,
        from_location_id: locA2,
        to_location_id: locA2,
        company_entity_id: entityA,
        quantity: 3,
        stage: "embroidery",
        instructions: `life-issue-${stamp}`,
      }, `life-issue-${stamp}`);
      const issueJobId = (issueLife.json?.result as { jobId?: string } | undefined)?.jobId;
      push("lifecycle job_issue → 200", issueLife.status === 200 && Boolean(issueJobId), issueLife.text);

      const recvPartial = await life("job_receive", {
        product_id: productA,
        received_location_id: locA2,
        from_location_id: locA2,
        company_entity_id: entityA,
        quantity_received: 1,
        job_id: issueJobId,
        agreed_rate: 40,
      }, `life-recv-partial-${stamp}`);
      push("lifecycle job_receive partial → 200", recvPartial.status === 200 && recvPartial.json?.ok === true, recvPartial.text);

      const recvFinal = await life("job_receive", {
        product_id: productA,
        received_location_id: locA2,
        from_location_id: locA2,
        company_entity_id: entityA,
        quantity_received: 2,
        job_id: issueJobId,
        agreed_rate: 40,
      }, `life-recv-final-${stamp}`);
      push("lifecycle job_receive final → 200", recvFinal.status === 200 && recvFinal.json?.ok === true, recvFinal.text);

      const saleLife = await life("sale", {
        company_entity_id: entityA,
        customer_name: `Life Customer ${stamp}`,
        invoice_number: `SALE-LIFE-${stamp}`,
        sale_date: new Date().toISOString().slice(0, 10),
        total: 500,
        default_location_id: locA2,
        lines: [{ product_id: productA, quantity: 2, rate: 250, discount: 0, line_total: 500, location_id: locA2 }],
      }, `life-sale-${stamp}`);
      const saleId = (saleLife.json?.result as { saleId?: string } | undefined)?.saleId;
      push("lifecycle sale → 200", saleLife.status === 200 && Boolean(saleId), saleLife.text);

      const sretLife = await life("sales_return", {
        product_id: productA,
        location_id: locA2,
        company_entity_id: entityA,
        quantity: 1,
        sale_id: saleId,
        reason: `life-return-${stamp}`,
        refund_amount: 250,
      }, `life-sret-${stamp}`);
      push("lifecycle sales_return → 200", sretLife.status === 200 && sretLife.json?.ok === true, sretLife.text);

      const pretLife = await life("purchase_return", {
        product_id: productA,
        location_id: locA,
        company_entity_id: entityA,
        quantity: 1,
        purchase_entry_id: (purchaseLife.json?.result as { purchaseId?: string } | undefined)?.purchaseId,
        reason: `life-pret-${stamp}`,
        total_amount: 100,
      }, `life-pret-${stamp}`);
      push("lifecycle purchase_return → 200", pretLife.status === 200 && pretLife.json?.ok === true, pretLife.text);

      const replaySale = await life("sale", {
        company_entity_id: entityA,
        customer_name: `Life Customer ${stamp}`,
        invoice_number: `SALE-LIFE-${stamp}`,
        sale_date: new Date().toISOString().slice(0, 10),
        total: 500,
        default_location_id: locA2,
        lines: [{ product_id: productA, quantity: 2, rate: 250, discount: 0, line_total: 500, location_id: locA2 }],
      }, `life-sale-${stamp}`);
      push("lifecycle idempotent sale replay", replaySale.status === 200 && replaySale.json?.duplicate === true, replaySale.text);

      // Owner B must not see A's sale; Owner A query must include sale.
      const anonB = createClient(cfg.url, cfg.anon, { auth: { persistSession: false, autoRefreshToken: false } });
      const { error: signB } = await anonB.auth.signInWithPassword({ email: emailB, password });
      if (signB) throw new Error(signB.message);
      const tokenB = (await anonB.auth.getSession()).data.session?.access_token;
      const queryB = await http("GET", "/api/operational/query", {
        headers: { "content-type": "application/json", Authorization: `Bearer ${tokenB}` },
      });
      const bSales = ((queryB.json?.data as { saleEntries?: { id: string }[] } | undefined)?.saleEntries) || [];
      push("cross-business isolation (B cannot see A sale)", !bSales.some((s) => s.id === saleId), `bSales=${bSales.length}`);

      const queryA2 = await http("GET", "/api/operational/query", { headers: authHeaders });
      const aSales = ((queryA2.json?.data as { saleEntries?: { id: string }[] } | undefined)?.saleEntries) || [];
      push("worker→owner query sees lifecycle sale", aSales.some((s) => s.id === saleId), `aSales=${aSales.length}`);

      const { data: unitsAfter } = await admin.from("inventory_units").select("quantity, status").eq("product_id", productA);
      const ownedQty = (unitsAfter || [])
        .filter((u) => ["in_stock", "reserved", "in_production", "in_transit"].includes(String(u.status)))
        .reduce((sum, u) => sum + Number(u.quantity || 0), 0);
      push("inventory reconciliation non-negative", ownedQty >= 0, `ownedQty=${ownedQty}`);
    } else {
      push("HTTP mutate/query (STAGING_BASE_URL)", false, "skipped — set STAGING_BASE_URL to exercise Next routes");
    }
  } catch (error) {
    push("remote staging flow", false, error instanceof Error ? error.message : String(error));
  } finally {
    // Cleanup best-effort (do not fail report)
    if (bizA) await admin.from("business_groups").delete().eq("id", bizA);
    if (bizB) await admin.from("business_groups").delete().eq("id", bizB);
    if (bizA) await admin.from("businesses").delete().eq("id", bizA);
    if (bizB) await admin.from("businesses").delete().eq("id", bizB);
    if (userA) await admin.auth.admin.deleteUser(userA);
    if (userB) await admin.auth.admin.deleteUser(userB);
  }

  const failed = results.filter((r) => !r.ok && !r.detail?.startsWith("skipped"));
  console.log(JSON.stringify({ ok: failed.length === 0, results, failed: failed.map((f) => f.name) }, null, 2));
  process.exit(failed.length ? 1 : 0);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
