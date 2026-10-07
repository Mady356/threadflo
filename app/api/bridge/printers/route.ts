import { bridgeRoute } from "@/lib/bridge/routes";
import { addPrinter, listPrinters } from "@/lib/bridge/service";

export const GET = bridgeRoute(async (ctx) => listPrinters(ctx));
export const POST = bridgeRoute(async (ctx, body) => {
  const printer = await addPrinter(ctx, body);
  return { id: printer.id };
});
