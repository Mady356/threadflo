import { bridgeRoute } from "@/lib/bridge/routes";
import { BridgeError } from "@/lib/bridge/service";
import { getTallyReview, releaseTallyReview, setTallyReviewMode } from "@/lib/bridge/tally-review";

export const GET = bridgeRoute(async (ctx) => getTallyReview(ctx));

export const POST = bridgeRoute(async (ctx, body) => {
  switch (body.action) {
    case "release":
      await releaseTallyReview(ctx, body.connectionId, body.through);
      break;
    case "mode":
      await setTallyReviewMode(ctx, body.connectionId, body.mode);
      break;
    default:
      throw new BridgeError("Unknown action.");
  }
  return getTallyReview(ctx);
});
