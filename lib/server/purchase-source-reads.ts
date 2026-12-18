import type * as T from "@/lib/os-types";
import { paged } from "@/lib/server/operational/paged-read";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { mapOperationalQueryToLocalData } from "@/lib/operational/map-query";

/** Codes and supplier lists for Purchase Entry, read on their own instead of through the whole-business snapshot. */
const CODE_LIMIT = 200000;
const SUPPLIER_LIMIT = 20000;

/** Every business product code, newest first. Item Master codes are product codes too. */
export async function businessProductCodes(groupId: string) {
  const admin = createSupabaseAdminClient();
  const res = await paged(
    "db_product_codes",
    (from, to, count) =>
      admin.from("products").select("id,code:metadata->>business_product_code", count ? { count: "exact" } : undefined)
        .eq("business_group_id", groupId).order("created_at", { ascending: false }).order("id").range(from, to),
    CODE_LIMIT,
  );
  if (res.error) throw Error("codes unavailable");
  return { codes: res.data.map((row) => (row.code as string | null) ?? null), complete: !res.truncated };
}

/** Saved suppliers and manufacturers, in the snapshot's party shape. */
export async function supplierParties(groupId: string) {
  const admin = createSupabaseAdminClient();
  const res = await paged(
    "db_supplier_parties",
    (from, to, count) =>
      admin.from("external_parties").select("*", count ? { count: "exact" } : undefined)
        .eq("business_group_id", groupId).in("party_type", ["supplier", "manufacturer"]).order("id").range(from, to),
    SUPPLIER_LIMIT,
  );
  if (res.error) throw Error("suppliers unavailable");
  const mapped = mapOperationalQueryToLocalData({ parties: res.data } as Parameters<typeof mapOperationalQueryToLocalData>[0]);
  return { rows: (mapped.parties || []) as T.ExternalParty[], complete: !res.truncated };
}
