import { requireBridgeContext } from "@/lib/bridge/context";
import { identityReviewState } from "@/lib/bridge/identity-review";
import { IdentityReviewView } from "@/components/bridge/views/IdentityReviewView";

export default async function IdentityReviewPage({ params }: { params: Promise<{ id: string }> }) {
  const [{ id }, ctx] = await Promise.all([params, requireBridgeContext()]);
  const state = await identityReviewState(ctx, id);
  return <IdentityReviewView connectionId={id} state={state} canReview={ctx.canManage} />;
}
