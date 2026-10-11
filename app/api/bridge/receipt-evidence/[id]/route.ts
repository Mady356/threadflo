import { bridgeRoute } from "@/lib/bridge/routes";
import { applyReviewedReceipt } from "@/lib/bridge/receipt-review";

export const POST = bridgeRoute<{ id: string }>((ctx, body, { id }) => applyReviewedReceipt(ctx, id, body));
