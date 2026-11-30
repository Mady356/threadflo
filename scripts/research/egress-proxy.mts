// Collector egress proxy entry. RESEARCH_EGRESS_PROVIDER=<provider id> [RESEARCH_EGRESS_SHOP=<shop>.myshopify.com]
import { createEgressProxy, egressAllowlist } from "../../lib/research/egress-proxy";

const provider = process.env.RESEARCH_EGRESS_PROVIDER;
if (!provider) throw new Error("RESEARCH_EGRESS_PROVIDER is required (exactly one provider per session)");
egressAllowlist(provider, process.env.RESEARCH_EGRESS_SHOP);
// The release candidate accepts no genuine provider destinations.
const allow: string[] = [];
const server = createEgressProxy({ allow });
server.listen(Number(process.env.RESEARCH_EGRESS_PORT ?? "3128"), "0.0.0.0", () =>
  console.log(JSON.stringify({ at: new Date().toISOString(), event: "egress_proxy_ready", provider, allow })));
process.on("SIGTERM", () => server.close(() => process.exit(0)));
