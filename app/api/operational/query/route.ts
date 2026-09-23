import { NextResponse } from "next/server";
import { authErrorResponse } from "@/lib/server/auth";
import { requireOperationalActor } from "@/lib/server/operational/authz";
import { createSupabaseAdminClient, hasSupabaseAdminClient } from "@/lib/supabase/admin";
import { isSupabaseConfigured } from "@/lib/supabase/config";
import { mapOperationalQueryToLocalData } from "@/lib/operational/map-query";

/**
 * Returns canonical operational snapshot for the authenticated business.
 * Used by Worker/Owner clients after cutover (and for cross-device refresh).
 */
export async function GET(request: Request) {
  if (!isSupabaseConfigured() || !hasSupabaseAdminClient()) {
    return NextResponse.json({ error: "Operational backend is not configured." }, { status: 503 });
  }

  try {
    const actor = await requireOperationalActor();
    const url = new URL(request.url);
    const claimed = url.searchParams.get("businessId");
    if (claimed && claimed !== actor.businessId && claimed !== actor.businessGroupId) {
      return NextResponse.json({ error: "Forged business id rejected." }, { status: 403 });
    }

    const admin = createSupabaseAdminClient();
    const bg = actor.businessGroupId;

    const { data: groupRow } = await admin
      .from("business_groups")
      .select("id, name, is_demo")
      .eq("id", bg)
      .maybeSingle();

    const [
      products,
      units,
      movements,
      purchases,
      purchaseLines,
      sales,
      saleLines,
      jobs,
      jobIssueSlips,
      jobReceiveRecords,
      purchaseReturns,
      locations,
      parties,
      companyEntities,
      accounting,
      media,
    ] = await Promise.all([
      admin.from("products").select("*").eq("business_group_id", bg).limit(5000),
      admin.from("inventory_units").select("*, products!inner(business_group_id)").eq("products.business_group_id", bg).limit(10000),
      admin.from("inventory_movements").select("*").eq("business_group_id", bg).order("created_at", { ascending: false }).limit(5000),
      admin.from("purchase_entries").select("*").eq("business_group_id", bg).order("created_at", { ascending: false }).limit(2000),
      admin.from("purchase_line_items").select("*").limit(10000),
      admin.from("sale_entries").select("*").eq("business_group_id", bg).order("created_at", { ascending: false }).limit(2000),
      admin.from("sale_line_items").select("*").limit(10000),
      admin.from("production_jobs").select("*").eq("business_group_id", bg).limit(2000),
      admin.from("job_issue_slips").select("*").limit(2000),
      admin.from("job_receive_records").select("*").order("created_at", { ascending: false }).limit(2000),
      admin.from("purchase_returns").select("*").order("created_at", { ascending: false }).limit(2000),
      admin.from("inventory_locations").select("*").eq("business_group_id", bg).limit(500),
      admin.from("external_parties").select("*").eq("business_group_id", bg).limit(2000),
      admin.from("company_entities").select("*").eq("business_group_id", bg).limit(200),
      admin.from("accounting_transactions").select("*").eq("business_group_id", bg).order("created_at", { ascending: false }).limit(5000),
      admin.from("media_assets").select("*").eq("business_group_id", bg).limit(2000),
    ]);

    const purchaseIds = new Set((purchases.data || []).map((p) => p.id as string));
    const saleIds = new Set((sales.data || []).map((s) => s.id as string));
    const jobIds = new Set((jobs.data || []).map((j) => j.id as string));

    const rawData = {
      products: products.data || [],
      inventoryUnits: (units.data || []).map((row) => {
        const { products: _p, ...unit } = row as Record<string, unknown>;
        return unit;
      }),
      movements: movements.data || [],
      purchases: purchases.data || [],
      purchaseLines: (purchaseLines.data || []).filter((line) => purchaseIds.has(String(line.purchase_entry_id))),
      saleEntries: sales.data || [],
      saleLines: (saleLines.data || []).filter((line) => saleIds.has(String(line.sale_entry_id))),
      jobs: jobs.data || [],
      jobIssueSlips: (jobIssueSlips.data || []).filter((slip) => jobIds.has(String(slip.job_id))),
      jobReceiveRecords: (jobReceiveRecords.data || []).filter(
        (rec) => !rec.job_id || jobIds.has(String(rec.job_id)),
      ),
      purchaseReturns: (purchaseReturns.data || []).filter((ret) => purchaseIds.has(String(ret.purchase_entry_id))),
      locations: locations.data || [],
      parties: parties.data || [],
      companyEntities: companyEntities.data || [],
      accounting: accounting.data || [],
      media: media.data || [],
      salesReturns: [],
    };

    const mapped = mapOperationalQueryToLocalData(rawData);

    return NextResponse.json({
      ok: true,
      businessId: actor.businessId,
      businessGroupId: actor.businessGroupId,
      isDemo: actor.isDemo,
      generatedAt: new Date().toISOString(),
      data: {
        ...mapped,
        businessGroup: {
          id: actor.businessGroupId,
          name: String(groupRow?.name || "Business"),
          business_type: "hybrid",
          created_at: new Date().toISOString(),
          is_demo: Boolean(groupRow?.is_demo ?? actor.isDemo),
        },
      },
      errors: {
        products: products.error?.message || null,
        units: units.error?.message || null,
        movements: movements.error?.message || null,
        purchases: purchases.error?.message || null,
        sales: sales.error?.message || null,
        jobs: jobs.error?.message || null,
        jobIssueSlips: jobIssueSlips.error?.message || null,
        jobReceiveRecords: jobReceiveRecords.error?.message || null,
        purchaseReturns: purchaseReturns.error?.message || null,
        accounting: accounting.error?.message || null,
        media: media.error?.message || null,
      },
    });
  } catch (error) {
    return authErrorResponse(error);
  }
}
