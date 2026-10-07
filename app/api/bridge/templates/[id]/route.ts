import { bridgeRoute } from "@/lib/bridge/routes";
import { archiveTemplate, BridgeError, duplicateTemplate, saveTemplate, testPrint } from "@/lib/bridge/service";

export const POST = bridgeRoute<{ id: string }>(async (ctx, body, { id }) => {
  switch (body.action) {
    case "save":
      return { template: await saveTemplate(ctx, id, body) };
    case "duplicate":
      return { template: await duplicateTemplate(ctx, id) };
    case "archive":
      await archiveTemplate(ctx, id);
      return { ok: true };
    case "test": {
      if (typeof body.printerId !== "string") throw new BridgeError("Choose a printer.");
      const job = await testPrint(ctx, body.printerId, id);
      return { jobId: job.id };
    }
    default:
      throw new BridgeError("Unknown action.");
  }
});
