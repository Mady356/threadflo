import { redirect } from "next/navigation";
import { BridgePermissionScreen } from "@/components/bridge/MobileBridgeSettings";
import { TallyReviewScreen } from "@/components/bridge/TallyReview";
import { getBridgePageAccess } from "@/lib/bridge/context";
import { canSeeTallyReview, getTallyReview, type TallyReview } from "@/lib/bridge/tally-review";

export const dynamic = "force-dynamic";

export default async function Page() {
  const access = await getBridgePageAccess();
  if (!access.authenticated || !access.context) redirect("/login?next=%2Fmore%2Fsettings%2Fbridge%2Ftally");
  if (!canSeeTallyReview(access.context)) return <BridgePermissionScreen message="Only an owner or admin can see entries for Tally." />;
  let review: TallyReview | null = null;
  try {
    review = await getTallyReview(access.context);
  } catch (error) {
    console.error("[bridge tally review] Could not load.", error);
  }
  return <TallyReviewScreen initial={review} backTo="/more/settings/bridge" />;
}
