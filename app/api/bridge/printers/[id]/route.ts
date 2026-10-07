import { bridgeRoute } from "@/lib/bridge/routes";
import { BridgeError, removePrinter, testPrint, updatePrinter } from "@/lib/bridge/service";

export const POST = bridgeRoute<{ id: string }>(async (ctx, body, { id }) => {
  switch (body.action) {
    case "update":
      await updatePrinter(ctx, id, body);
      return { ok: true };
    case "remove":
      await removePrinter(ctx, id);
      return { ok: true };
    case "test": {
      const job = await testPrint(ctx, id, typeof body.templateId === "string" ? body.templateId : undefined);
      return { jobId: job.id };
    }
    default:
      throw new BridgeError("Unknown action.");
  }
});
