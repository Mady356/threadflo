import { bridgeRoute } from "@/lib/bridge/routes";
import { identityReviewState, reviewIdentity } from "@/lib/bridge/identity-review";
import { readTallyMasterSnapshot } from "@/lib/bridge/service";

export const GET = bridgeRoute<{ id: string }>((ctx, _body, { id }) => identityReviewState(ctx, id));
export const POST = bridgeRoute<{ id: string }>((ctx, body, { id }) => body.action === "fetch" ? readTallyMasterSnapshot(ctx, id) : reviewIdentity(ctx, id, body));
