import { AuthError } from "./auth";

/** Server-only deployment controls. An enabled feature still requires its normal grants. */
export function configuredPilot() {
  const configured = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(
    process.env.THREADFLO_AGENT_PILOT_BUSINESS_ID ?? "",
  );
  return {
    stock: configured && process.env.THREADFLO_PRODUCT_STOCK_PILOT === "1",
    orders: configured && process.env.THREADFLO_ORDER_OPERATIONS_PILOT === "1",
  };
}

export function merchantAgentPilot(businessId: string | undefined) {
  return businessId &&
    businessId === process.env.THREADFLO_AGENT_PILOT_BUSINESS_ID
    ? configuredPilot()
    : { stock: false, orders: false };
}

export function requirePilot(
  agent: keyof ReturnType<typeof configuredPilot>,
  businessId: string,
) {
  if (!merchantAgentPilot(businessId)[agent])
    throw new AuthError("Agent unavailable.", 404);
}

export function pilotUnavailable() {
  return Response.json(
    { error: "Agent unavailable." },
    {
      status: 404,
      headers: { "Cache-Control": "private, no-store" },
    },
  );
}
