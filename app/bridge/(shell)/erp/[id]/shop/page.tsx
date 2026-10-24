import { requireBridgeContext } from "@/lib/bridge/context";
import { ShopImport } from "@/components/bridge/ShopImport";
import { redirect } from "next/navigation";
export default async function Page({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const ctx = await requireBridgeContext();
  if (!ctx.canManage) redirect("/erp");
  const { id } = await params;
  return <ShopImport id={id} />;
}
