import { bridgeRoute } from "@/lib/bridge/routes";
import { listReceiptEvidence } from "@/lib/bridge/receipt-review";
import { readTallyReceipts } from "@/lib/bridge/service";

export const GET = bridgeRoute<{ id: string }>((ctx, _body, { id }) => listReceiptEvidence(ctx, id));
export const POST = bridgeRoute<{ id: string }>(async (ctx, _body, { id }) => ({ jobId: (await readTallyReceipts(ctx, id)).id }));
