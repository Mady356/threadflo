import {
  createSupabaseAdminClient,
  hasSupabaseAdminClient,
} from "@/lib/supabase/admin";
import { AccountingService } from "@/lib/integrations/accounting/service";
import { getAccountingConnectionStatus } from "@/lib/integrations/accounting/repository";

export async function readZohoStatus(businessId: string) {
  const c = await getAccountingConnectionStatus(businessId);
  const configured = AccountingService.isZohoConfigured();
  const base = { configured, company: c?.provider_organization_name || null };
  if (!c || c.status === "disconnected")
    return {
      ...base,
      label: configured ? "Not connected" : "Setup unavailable",
      sync: null,
    };
  if (c.status === "error")
    return { ...base, label: "Needs attention", sync: null };
  if (!c.provider_organization_id || !hasSupabaseAdminClient())
    return { ...base, label: "Setup incomplete", sync: null };

  const { data, error } = await createSupabaseAdminClient()
    .from("bridge_cloud_settings")
    .select("enabled,reviewed_at")
    .eq("business_id", businessId)
    .eq("connection_id", c.id)
    .eq("organization_id", c.provider_organization_id)
    .maybeSingle();
  if (error) throw error;
  return {
    ...base,
    label: "Connected",
    sync: data?.enabled
      ? "Active for configured store"
      : data?.reviewed_at
        ? "Sync paused"
        : "Setup incomplete",
  };
}
