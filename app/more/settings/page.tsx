import { AdminPage } from "@/components/threadflo/Admin";
import { getBridgePageAccess } from "@/lib/bridge/context";

export const dynamic = "force-dynamic";

export default async function Page() {
  const access = await getBridgePageAccess();
  return <AdminPage kind="settings" bridgeCanManage={Boolean(access.context?.canManage)} />;
}
