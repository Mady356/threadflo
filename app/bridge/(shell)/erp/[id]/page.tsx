import { notFound } from "next/navigation";
import { ErpDetailView } from "@/components/bridge/views/ErpDetailView";
import { requireBridgeContext } from "@/lib/bridge/context";
import { getErpConnection, getSettings } from "@/lib/bridge/service";

export default async function ErpConnectionPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const ctx = await requireBridgeContext();
  const [data, settings] = await Promise.all([getErpConnection(ctx, id), getSettings(ctx.businessId)]);
  if (!data) notFound();
  return <ErpDetailView key={data.connection.id} ctx={ctx} {...data} folders={settings.folders} />;
}
