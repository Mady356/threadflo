import { redirect } from "next/navigation";
import { getBridgePageAccess } from "@/lib/bridge/context";
import { getBridgeStore } from "@/lib/bridge/store";
import type { ErpConnectionRow } from "@/lib/bridge/types";
import { ShopImport } from "@/components/bridge/ShopImport";
import { Screen, Row, Empty } from "@/components/threadflo/ui";
import { BridgePermissionScreen } from "@/components/bridge/MobileBridgeSettings";
export const dynamic = "force-dynamic";
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ connection?: string }>;
}) {
  const access = await getBridgePageAccess();
  if (!access.authenticated)
    redirect("/login?next=%2Fmore%2Fsettings%2Fbridge%2Fshop");
  if (!access.context?.canManage) return <BridgePermissionScreen />;
  const connections = await getBridgeStore().select<ErpConnectionRow>(
    "erp_connections",
    {
      business_id: access.context.businessId,
      provider: "tally",
      disconnected_at: null,
    },
  );
  const q = await searchParams,
    selected =
      connections.find((c) => c.id === q.connection) ||
      (connections.length === 1 ? connections[0] : null);
  return (
    <Screen title="Tally shop data" back="/more/settings/bridge" detail>
      {selected ? (
        <ShopImport id={selected.id} />
      ) : connections.length ? (
        <div className="tf-list">
          {connections.map((c) => (
            <Row
              key={c.id}
              title={String(c.config.company || c.display_name)}
              href={`/more/settings/bridge/shop?connection=${encodeURIComponent(c.id)}`}
            />
          ))}
        </div>
      ) : (
        <Empty title="Connect Tally first">
          Open ERP Connections in Threadflo Bridge to choose your company.
        </Empty>
      )}
    </Screen>
  );
}
