import { notFound } from "next/navigation";
import { requireBridgeContext } from "@/lib/bridge/context";
import { getErpConnection } from "@/lib/bridge/service";
import { listReceiptEvidence } from "@/lib/bridge/receipt-review";
import { getBridgeStore } from "@/lib/bridge/store";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { ReceiptReviewView, type ReceiptSaleChoice } from "@/components/bridge/views/ReceiptReviewView";

export default async function ReceiptReviewPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const ctx = await requireBridgeContext();
  const connection = await getErpConnection(ctx, id);
  if (!connection || connection.connection.provider !== "tally") notFound();
  const rows = await listReceiptEvidence(ctx, id);
  const databaseAvailable = getBridgeStore().kind === "supabase";
  let sales: ReceiptSaleChoice[] = [];
  if (databaseAvailable) {
    const { data, error } = await createSupabaseAdminClient().from("sales_visits").select("id,revision,company_entity_id,document,total,paid,returned").eq("business_id", ctx.businessId).eq("status", "confirmed").order("updated_at", { ascending: false }).limit(50);
    if (error) throw new Error("Cannot load canonical sale allocations");
    sales = (data ?? []).map(s => ({ id: s.id, revision: s.revision, branch: s.company_entity_id, label: `${s.document?.document?.h?.bill_no || s.id} · ${s.document?.document?.h?.party_name || "Verify customer in Sales"}`, outstanding: Number(s.total) - Number(s.paid) - Number(s.returned) }));
  }
  return <ReceiptReviewView connectionId={id} rows={rows} sales={sales} canReview={ctx.canManage} databaseAvailable={databaseAvailable} />;
}
