/** Explicit, exact-host fixture dispatch. An unregistered host is an error, never a real-network fallback. */
import { MutationBlocked } from "../contract";
import type { Transport } from "../http";

export class FixtureTransportRegistry {
  private readonly routes = new Map<string, { provider: string; transport: Transport }>();
  register(input: { provider: string; hosts: readonly string[]; transport: Transport }) {
    if (!input.provider || !input.hosts.length) throw new Error("Fixture registration needs a provider and exact hosts");
    if (new Set(input.hosts).size !== input.hosts.length) throw new Error("Duplicate fixture hosts in one registration");
    for (const host of input.hosts) {
      if (!/^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(host) || this.routes.has(host)) throw new Error("Invalid or overlapping fixture host registration");
    }
    for (const host of input.hosts) this.routes.set(host, { provider: input.provider, transport: input.transport });
    return this;
  }
  readonly transport: Transport = async (request, limits) => {
    const url = new URL(request.url);
    if (url.protocol !== "https:" || url.port || url.username || url.password || url.hash) throw new MutationBlocked("Invalid fixture URL");
    const route = this.routes.get(url.hostname);
    if (!route) throw new MutationBlocked("No synthetic fixture is registered for this host");
    return route.transport(request, limits);
  };
  registrations() { return [...this.routes].map(([host, route]) => ({ host, provider: route.provider, synthetic: true })); }
}
