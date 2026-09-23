/**
 * Versioned demo database seeder.
 * Uses the same buildSyntheticDemoBundle mapping as the local importer —
 * does NOT replay domain services (would double-count stock).
 */
import { buildSyntheticDemoBundle } from "@/lib/demo/map-synthetic-demo";
import { getDemoSeedMeta, DEMO_SEED_SLUG } from "@/lib/demo/seed-meta";
import {
  SYNTHETIC_DEMO_BUSINESS_ID,
  assertSyntheticDemoTenant,
} from "@/lib/demo/synthetic-tenant";
import { assertDemoMutationAllowed, isDemoEnvironment } from "@/lib/server/environment";
import { createSupabaseAdminClient, hasSupabaseAdminClient } from "@/lib/supabase/admin";
import type { TemporaryLocalData } from "@/services/data/temporaryLocalDataStore";

/** Stable UUID for the demo auth business / business_group bridge. */
export const DEMO_AUTH_BUSINESS_UUID = "a1000001-2026-4000-8000-000000000001";

export type DemoSeedStatus = {
  installed: boolean;
  seedVersion: string | null;
  checksum: string | null;
  expectedChecksum: string;
  expectedVersion: string;
  asOf: string | null;
  recordCounts: Record<string, number>;
  updatedAt: string | null;
  businessId: string;
  matchesFixture: boolean;
};

function stripManifest(bundle: ReturnType<typeof buildSyntheticDemoBundle>): TemporaryLocalData {
  const { manifest: _m, ...rest } = bundle;
  return {
    ...rest,
    isSyntheticDemo: true,
    businessGroup: bundle.businessGroup,
  };
}

async function ensureDemoBusiness(admin: ReturnType<typeof createSupabaseAdminClient>) {
  const meta = getDemoSeedMeta();
  const { data: existing } = await admin.from("businesses").select("*").eq("id", DEMO_AUTH_BUSINESS_UUID).maybeSingle();
  if (!existing) {
    const { error } = await admin.from("businesses").insert({
      id: DEMO_AUTH_BUSINESS_UUID,
      name: "Palki Demo (Synthetic)",
    });
    if (error) throw new Error(`Could not create demo business: ${error.message}`);
  }

  await admin.from("business_groups").upsert({
    id: DEMO_AUTH_BUSINESS_UUID,
    name: "Palki Demo (Synthetic)",
    auth_business_id: DEMO_AUTH_BUSINESS_UUID,
    is_demo: true,
  });

  return { businessId: DEMO_AUTH_BUSINESS_UUID, meta };
}

export async function getDemoSeedStatus(): Promise<DemoSeedStatus> {
  const expected = getDemoSeedMeta();
  if (!hasSupabaseAdminClient()) {
    return {
      installed: false,
      seedVersion: null,
      checksum: null,
      expectedChecksum: expected.checksum,
      expectedVersion: expected.version,
      asOf: expected.asOf,
      recordCounts: {},
      updatedAt: null,
      businessId: DEMO_AUTH_BUSINESS_UUID,
      matchesFixture: false,
    };
  }
  const admin = createSupabaseAdminClient();
  const { data } = await admin
    .from("demo_seed_installations")
    .select("*")
    .eq("business_id", DEMO_AUTH_BUSINESS_UUID)
    .eq("seed_slug", DEMO_SEED_SLUG)
    .maybeSingle();

  const checksum = (data?.manifest_checksum as string) || null;
  const seedVersion = (data?.seed_version as string) || null;
  return {
    installed: Boolean(data),
    seedVersion,
    checksum,
    expectedChecksum: expected.checksum,
    expectedVersion: expected.version,
    asOf: (data?.as_of as string) || expected.asOf,
    recordCounts: (data?.record_counts as Record<string, number>) || {},
    updatedAt: (data?.installed_at as string) || null,
    businessId: DEMO_AUTH_BUSINESS_UUID,
    matchesFixture: checksum === expected.checksum && seedVersion === expected.version,
  };
}

export async function loadDemoSeed(input?: { force?: boolean; actorUserId?: string | null }) {
  assertDemoMutationAllowed("loadDemoSeed");
  assertSyntheticDemoTenant(SYNTHETIC_DEMO_BUSINESS_ID, "loadDemoSeed");
  if (!hasSupabaseAdminClient()) throw new Error("Supabase admin client required to seed demo database.");

  const admin = createSupabaseAdminClient();
  const { businessId, meta } = await ensureDemoBusiness(admin);
  const status = await getDemoSeedStatus();

  if (!input?.force && status.matchesFixture && status.installed) {
    const { data: snap } = await admin
      .from("demo_operational_snapshots")
      .select("payload, analytics_as_of, updated_at")
      .eq("business_id", businessId)
      .maybeSingle();
    return {
      ok: true as const,
      duplicate: true,
      status,
      analyticsAsOf: snap?.analytics_as_of || null,
      payload: (snap?.payload as TemporaryLocalData) || null,
    };
  }

  const bundle = buildSyntheticDemoBundle();
  const payload = stripManifest(bundle);
  const counts = {
    products: payload.products?.length || 0,
    inventoryUnits: payload.inventoryUnits?.length || 0,
    movements: payload.movements?.length || 0,
    purchases: payload.purchases?.length || 0,
    saleEntries: payload.saleEntries?.length || 0,
    jobs: payload.jobs?.length || 0,
    parties: payload.parties?.length || 0,
  };

  const { error: snapError } = await admin.from("demo_operational_snapshots").upsert({
    business_id: businessId,
    seed_version: meta.version,
    manifest_checksum: meta.checksum,
    analytics_as_of: payload.analyticsAsOf || null,
    payload,
    updated_at: new Date().toISOString(),
  });
  if (snapError) throw new Error(`Demo snapshot upsert failed: ${snapError.message}`);

  const { error: installError } = await admin.from("demo_seed_installations").upsert({
    business_id: businessId,
    business_group_id: businessId,
    seed_slug: DEMO_SEED_SLUG,
    seed_version: meta.version,
    manifest_checksum: meta.checksum,
    as_of: meta.asOf,
    record_counts: counts,
    installed_by: input?.actorUserId || null,
    installed_at: new Date().toISOString(),
  });
  if (installError) throw new Error(`Demo installation record failed: ${installError.message}`);

  return {
    ok: true as const,
    duplicate: false,
    status: await getDemoSeedStatus(),
    analyticsAsOf: payload.analyticsAsOf || null,
    payload,
  };
}

export async function resetDemoSeed(input?: { actorUserId?: string | null; confirm?: boolean }) {
  assertDemoMutationAllowed("resetDemoSeed");
  assertSyntheticDemoTenant(SYNTHETIC_DEMO_BUSINESS_ID, "resetDemoSeed");
  if (!input?.confirm) throw new Error("Reset requires confirm=true. Post-seed transactions will be discarded.");
  return loadDemoSeed({ force: true, actorUserId: input.actorUserId });
}

export async function persistDemoSnapshot(payload: TemporaryLocalData, actorUserId?: string | null) {
  assertDemoMutationAllowed("persistDemoSnapshot");
  if (!payload.isSyntheticDemo && !payload.businessGroup?.is_demo) {
    throw new Error("Refused persistDemoSnapshot: payload is not synthetic demo data.");
  }
  assertSyntheticDemoTenant(payload.businessGroup?.id || SYNTHETIC_DEMO_BUSINESS_ID, "persistDemoSnapshot");
  if (!hasSupabaseAdminClient()) throw new Error("Supabase admin client required.");

  const admin = createSupabaseAdminClient();
  await ensureDemoBusiness(admin);
  const meta = getDemoSeedMeta();
  const { error } = await admin.from("demo_operational_snapshots").upsert({
    business_id: DEMO_AUTH_BUSINESS_UUID,
    seed_version: `${meta.version}+live`,
    manifest_checksum: meta.checksum,
    analytics_as_of: payload.analyticsAsOf || null,
    payload: { ...payload, isSyntheticDemo: true },
    updated_at: new Date().toISOString(),
  });
  if (error) throw new Error(error.message);
  return { ok: true as const, updatedAt: new Date().toISOString(), actorUserId: actorUserId || null };
}

export async function fetchDemoSnapshot(): Promise<TemporaryLocalData | null> {
  if (!hasSupabaseAdminClient()) return null;
  const admin = createSupabaseAdminClient();
  const { data } = await admin
    .from("demo_operational_snapshots")
    .select("payload")
    .eq("business_id", DEMO_AUTH_BUSINESS_UUID)
    .maybeSingle();
  return (data?.payload as TemporaryLocalData) || null;
}

export function demoAccountingBlockedReason() {
  if (isDemoEnvironment()) return "demo_environment";
  return "demo_business";
}
