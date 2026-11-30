import { redirect } from "next/navigation";
import { getBridgePageAccess } from "@/lib/bridge/context";
import { BridgePermissionScreen } from "@/components/bridge/MobileBridgeSettings";
import { MigrationReview } from "@/components/bridge/MigrationReview";
import { Screen } from "@/components/threadflo/ui";
export const dynamic = "force-dynamic";
export default async function Page() {
  const access = await getBridgePageAccess();
  if (!access.authenticated)
    redirect("/login?next=%2Fmore%2Fsettings%2Fbridge%2Fmigration");
  if (!access.context?.canManage) return <BridgePermissionScreen />;
  return (
    <Screen
      title="Existing business migration"
      back="/more/settings/bridge"
      detail
    >
      <MigrationReview />
    </Screen>
  );
}
