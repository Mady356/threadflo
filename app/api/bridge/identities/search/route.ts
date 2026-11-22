import { bridgeRoute } from "@/lib/bridge/routes";
import { canonicalIdentityChoices } from "@/lib/bridge/identity-review";

export const GET = bridgeRoute(async (ctx, _body, _params, request) => {
  const query = new URL(request.url).searchParams;
  return canonicalIdentityChoices(ctx, query.get("kind") ?? "", query.get("q") ?? "", query.get("entity") || undefined);
});
