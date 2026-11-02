import { redirect } from "next/navigation";
import { getBridgePageAccess } from "@/lib/bridge/context";
import { Screen } from "@/components/threadflo/ui";
import { ZohoBooksSettings } from "@/components/bridge/ZohoBooksSettings";
export const dynamic = "force-dynamic";
export default async function Page() {
  const access = await getBridgePageAccess();
  if (!access.authenticated)
    redirect("/login?next=%2Fmore%2Fsettings%2Fbridge%2Fzoho");
  if (!access.context?.canManage)
    return (
      <Screen title="Zoho Books" back="/more/settings/bridge" detail>
        <p>Only an owner or admin can manage Zoho Books.</p>
      </Screen>
    );
  return <ZohoBooksSettings />;
}
