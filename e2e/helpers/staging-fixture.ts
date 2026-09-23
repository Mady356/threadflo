import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { loadStagingEnv } from "./staging-env";

export type BrowserValidationFixture = {
  stamp: string;
  password: string;
  businessAId: string;
  businessBId: string;
  entityAId: string;
  locAId: string;
  locBId: string;
  productId: string;
  productBarcode: string;
  productTitle: string;
  supplierId: string;
  supplierName: string;
  karigarId: string;
  karigarName: string;
  customerName: string;
  customerPhone: string;
  owner: { userId: string; email: string };
  worker: { userId: string; email: string };
  ownerB: { userId: string; email: string };
};

let cachedAdmin: SupabaseClient | null = null;

export function adminClient(): SupabaseClient {
  loadStagingEnv();
  if (cachedAdmin) return cachedAdmin;
  cachedAdmin = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { persistSession: false, autoRefreshToken: false } },
  );
  return cachedAdmin;
}

export async function signInToken(email: string, password: string): Promise<string> {
  loadStagingEnv();
  const client = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    { auth: { persistSession: false, autoRefreshToken: false } },
  );
  const { data, error } = await client.auth.signInWithPassword({ email, password });
  if (error || !data.session) throw new Error(`sign-in failed for ${email}: ${error?.message}`);
  return data.session.access_token;
}

const OWNED = new Set(["in_stock", "reserved", "in_production", "in_transit"]);

export async function ownedQty(admin: SupabaseClient, productId: string): Promise<number> {
  const { data, error } = await admin.from("inventory_units").select("quantity, status").eq("product_id", productId);
  if (error) throw new Error(error.message);
  return (data || [])
    .filter((u) => OWNED.has(String(u.status)))
    .reduce((sum, u) => sum + Math.max(0, Number(u.quantity) || 0), 0);
}

export async function locationQty(
  admin: SupabaseClient,
  productId: string,
  locationId: string,
  statuses: string[] = ["in_stock", "reserved"],
): Promise<number> {
  const { data, error } = await admin
    .from("inventory_units")
    .select("quantity, status")
    .eq("product_id", productId)
    .eq("location_id", locationId);
  if (error) throw new Error(error.message);
  const allow = new Set(statuses);
  return (data || [])
    .filter((u) => allow.has(String(u.status)))
    .reduce((sum, u) => sum + Math.max(0, Number(u.quantity) || 0), 0);
}

export async function statusQty(admin: SupabaseClient, productId: string, status: string): Promise<number> {
  const { data, error } = await admin
    .from("inventory_units")
    .select("quantity")
    .eq("product_id", productId)
    .eq("status", status);
  if (error) throw new Error(error.message);
  return (data || []).reduce((sum, u) => sum + Math.max(0, Number(u.quantity) || 0), 0);
}

async function createAuthUser(admin: SupabaseClient, email: string, password: string) {
  const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (error || !data.user) throw new Error(error?.message || "createUser failed");
  return data.user.id;
}

/**
 * Isolated staging fixture for authenticated browser validation.
 * Business A: owner + inventory worker. Business B: owner only (tenant isolation).
 * No starting inventory — purchase creates stock.
 * Cleanup deletes only fixture-owned rows / auth users.
 */
export async function createBrowserValidationFixture(): Promise<BrowserValidationFixture> {
  loadStagingEnv();
  const admin = adminClient();
  const stamp = `${Date.now()}`;
  const password = `BrowserVal-${stamp}!`;
  const ownerEmail = `bv-owner-a-${stamp}@example.com`;
  const workerEmail = `bv-worker-a-${stamp}@example.com`;
  const ownerBEmail = `bv-owner-b-${stamp}@example.com`;
  const productBarcode = `BV-${stamp}`;
  const productTitle = `BV Product ${stamp}`;
  const supplierName = `BV Supplier ${stamp}`;
  const karigarName = `BV Karigar ${stamp}`;
  const customerName = `BV Customer ${stamp}`;
  const customerPhone = `9${stamp.slice(-9)}`;

  const ownerId = await createAuthUser(admin, ownerEmail, password);
  const workerId = await createAuthUser(admin, workerEmail, password);
  const ownerBId = await createAuthUser(admin, ownerBEmail, password);

  const { data: businesses, error: bErr } = await admin.from("businesses").insert([
    { name: `Browser Val A ${stamp}` },
    { name: `Browser Val B ${stamp}` },
  ]).select("id, name");
  if (bErr || !businesses?.length) throw new Error(bErr?.message || "business insert failed");
  const businessAId = businesses.find((b) => String(b.name).includes(" A "))!.id as string;
  const businessBId = businesses.find((b) => String(b.name).includes(" B "))!.id as string;

  const { error: pErr } = await admin.from("user_profiles").insert([
    { user_id: ownerId, business_id: businessAId, full_name: "BV Owner A", role: "owner" },
    { user_id: workerId, business_id: businessAId, full_name: "BV Worker A", role: "inventory" },
    { user_id: ownerBId, business_id: businessBId, full_name: "BV Owner B", role: "owner" },
  ]);
  if (pErr) throw new Error(pErr.message);

  const { error: gErr } = await admin.from("business_groups").insert([
    { id: businessAId, name: `Browser Val A ${stamp}`, auth_business_id: businessAId, is_demo: false },
    { id: businessBId, name: `Browser Val B ${stamp}`, auth_business_id: businessBId, is_demo: false },
  ]);
  if (gErr) throw new Error(gErr.message);

  const { data: ents, error: eErr } = await admin.from("company_entities").insert([
    { name: "BV A Entity", business_group_id: businessAId },
    { name: "BV B Entity", business_group_id: businessBId },
  ]).select("id, business_group_id");
  if (eErr || !ents?.length) throw new Error(eErr?.message || "entities failed");
  const entityAId = ents.find((e) => e.business_group_id === businessAId)!.id as string;

  const { data: locs, error: lErr } = await admin.from("inventory_locations").insert([
    { name: "Godown A", company_entity_id: entityAId, business_group_id: businessAId },
    { name: "Godown B", company_entity_id: entityAId, business_group_id: businessAId },
  ]).select("id, name");
  if (lErr || !locs?.length) throw new Error(lErr?.message || "locations failed");
  const locAId = locs.find((l) => l.name === "Godown A")!.id as string;
  const locBId = locs.find((l) => l.name === "Godown B")!.id as string;

  const { data: parties, error: partyErr } = await admin.from("external_parties").insert([
    { name: supplierName, party_type: "supplier", business_group_id: businessAId, phone: "9000000001" },
    { name: karigarName, party_type: "karigar", business_group_id: businessAId, phone: "9000000002" },
    { name: customerName, party_type: "customer", business_group_id: businessAId, phone: customerPhone },
  ]).select("id, party_type");
  if (partyErr || !parties?.length) throw new Error(partyErr?.message || "parties failed");
  const supplierId = parties.find((p) => p.party_type === "supplier")!.id as string;
  const karigarId = parties.find((p) => p.party_type === "karigar")!.id as string;

  const { data: products, error: prodErr } = await admin.from("products").insert([{
    title: productTitle,
    product_type: "finished",
    status: "active",
    business_group_id: businessAId,
    barcode: productBarcode,
    sku: productBarcode,
    category: "Saree",
    supplier_id: supplierId,
    current_location_id: locAId,
    current_entity_id: entityAId,
  }]).select("id");
  if (prodErr || !products?.[0]) throw new Error(prodErr?.message || "product insert failed");

  const fx: BrowserValidationFixture = {
    stamp,
    password,
    businessAId,
    businessBId,
    entityAId,
    locAId,
    locBId,
    productId: products[0].id as string,
    productBarcode,
    productTitle,
    supplierId,
    supplierName,
    karigarId,
    karigarName,
    customerName,
    customerPhone,
    owner: { userId: ownerId, email: ownerEmail },
    worker: { userId: workerId, email: workerEmail },
    ownerB: { userId: ownerBId, email: ownerBEmail },
  };

  process.env.STAGING_BROWSER_OWNER_EMAIL = ownerEmail;
  process.env.STAGING_BROWSER_OWNER_PASSWORD = password;
  process.env.STAGING_BROWSER_WORKER_EMAIL = workerEmail;
  process.env.STAGING_BROWSER_WORKER_PASSWORD = password;
  process.env.STAGING_BROWSER_OWNER_B_EMAIL = ownerBEmail;
  process.env.STAGING_BROWSER_OWNER_B_PASSWORD = password;
  process.env.STAGING_BROWSER_BUSINESS_A_ID = businessAId;
  process.env.STAGING_BROWSER_BUSINESS_B_ID = businessBId;
  process.env.STAGING_BROWSER_PRODUCT_BARCODE = productBarcode;

  return fx;
}

/** Delete only fixture-owned rows. Never wipe unrelated staging/merchant data. */
export async function cleanupBrowserValidationFixture(fx: BrowserValidationFixture) {
  const admin = adminClient();
  const bg = fx.businessAId;
  const bgB = fx.businessBId;

  const safe = async (label: string, fn: () => PromiseLike<{ error: { message: string } | null }>) => {
    try {
      const { error } = await fn();
      if (error) console.warn(`[fixture cleanup] ${label}: ${error.message}`);
    } catch (error) {
      console.warn(`[fixture cleanup] ${label}: ${error instanceof Error ? error.message : String(error)}`);
    }
  };

  await safe("sale_lines", async () => {
    const { data } = await admin.from("sale_entries").select("id").eq("business_group_id", bg);
    const ids = (data || []).map((r) => r.id);
    if (!ids.length) return { error: null };
    return admin.from("sale_line_items").delete().in("sale_entry_id", ids);
  });
  // Cross-tenant leakage may attach foreign sale lines to fixture products — clear by product too.
  await safe("sale_lines_by_product", () => admin.from("sale_line_items").delete().eq("product_id", fx.productId));
  await safe("sales_returns", async () => {
    // No dedicated sales_returns table — synthesized from accounting
    return { error: null };
  });
  await safe("sales", () => admin.from("sale_entries").delete().eq("business_group_id", bg));
  await safe("sales B product", async () => {
    const { data } = await admin.from("sale_entries").select("id").eq("business_group_id", bgB);
    const ids = (data || []).map((r) => r.id);
    if (!ids.length) return { error: null };
    await admin.from("sale_line_items").delete().in("sale_entry_id", ids);
    return admin.from("sale_entries").delete().eq("business_group_id", bgB);
  });

  await safe("purchase_lines", async () => {
    const { data } = await admin.from("purchase_entries").select("id").eq("business_group_id", bg);
    const ids = (data || []).map((r) => r.id);
    if (!ids.length) return { error: null };
    return admin.from("purchase_line_items").delete().in("purchase_entry_id", ids);
  });
  await safe("purchase_returns", async () => {
    const { data } = await admin.from("purchase_entries").select("id").eq("business_group_id", bg);
    const ids = (data || []).map((r) => r.id);
    if (!ids.length) return { error: null };
    return admin.from("purchase_returns").delete().in("purchase_entry_id", ids);
  });
  await safe("purchases", () => admin.from("purchase_entries").delete().eq("business_group_id", bg));

  await safe("job_receives", async () => {
    const { data } = await admin.from("production_jobs").select("id").eq("business_group_id", bg);
    const ids = (data || []).map((r) => r.id);
    if (!ids.length) return { error: null };
    return admin.from("job_receive_records").delete().in("job_id", ids);
  });
  await safe("job_slips", async () => {
    const { data } = await admin.from("production_jobs").select("id").eq("business_group_id", bg);
    const ids = (data || []).map((r) => r.id);
    if (!ids.length) return { error: null };
    return admin.from("job_issue_slips").delete().in("job_id", ids);
  });
  await safe("jobs", () => admin.from("production_jobs").delete().eq("business_group_id", bg));
  await safe("movements", () => admin.from("inventory_movements").delete().eq("business_group_id", bg));
  await safe("movements B", () => admin.from("inventory_movements").delete().eq("business_group_id", bgB));
  await safe("units", () => admin.from("inventory_units").delete().eq("product_id", fx.productId));
  await safe("accounting", () => admin.from("accounting_transactions").delete().eq("business_group_id", bg));
  await safe("accounting B", () => admin.from("accounting_transactions").delete().eq("business_group_id", bgB));
  await safe("idempotency", () => admin.from("operational_idempotency_keys").delete().eq("business_id", bg));

  await safe("products", () => admin.from("products").delete().eq("id", fx.productId));
  await safe("parties", () => admin.from("external_parties").delete().eq("business_group_id", bg));
  await safe("locations", () => admin.from("inventory_locations").delete().eq("business_group_id", bg));
  await safe("entities", () => admin.from("company_entities").delete().eq("business_group_id", bg));

  await safe("products B", () => admin.from("products").delete().eq("business_group_id", bgB));
  await safe("locations B", () => admin.from("inventory_locations").delete().eq("business_group_id", bgB));
  await safe("entities B", () => admin.from("company_entities").delete().eq("business_group_id", bgB));
  await safe("parties B", () => admin.from("external_parties").delete().eq("business_group_id", bgB));
  await safe("idempotency B", () => admin.from("operational_idempotency_keys").delete().eq("business_id", bgB));

  await safe("profiles", () =>
    admin.from("user_profiles").delete().in("user_id", [fx.owner.userId, fx.worker.userId, fx.ownerB.userId]));
  await safe("groups", () => admin.from("business_groups").delete().in("id", [bg, bgB]));
  await safe("businesses", () => admin.from("businesses").delete().in("id", [bg, bgB]));

  for (const id of [fx.owner.userId, fx.worker.userId, fx.ownerB.userId]) {
    const { error } = await admin.auth.admin.deleteUser(id);
    if (error) console.warn(`[fixture cleanup] auth user ${id}: ${error.message}`);
  }
}
