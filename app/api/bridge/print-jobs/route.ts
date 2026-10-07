import { bridgeRoute } from "@/lib/bridge/routes";
import { createPrintJob, type CreatePrintJobInput } from "@/lib/bridge/service";

/**
 * Create a print job. Called by the main Threadflo app (web and mobile), e.g.
 * "Print labels" after receiving a purchase. Threadflo supplies the label
 * values; Bridge only prints them. Send an idempotencyKey so a double tap or
 * network retry never prints twice.
 */
export const POST = bridgeRoute(async (ctx, body) => {
  const { job, duplicate } = await createPrintJob(ctx, body as unknown as CreatePrintJobInput);
  return { id: job.id, status: job.status, quantity: job.quantity, duplicate };
});
