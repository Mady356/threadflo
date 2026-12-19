/** Trusted worker-only connector registration. No provider, URL, or module is loaded from request input. */
import type { Credentials, LocalConnectorClient } from "./contract";
import { AccessDenied, AuthorizationRequired, MutationBlocked } from "./contract";
import { withActor, type Db } from "./db";
import { getAdapter } from "./registry";

import type { TallyInvocationIntent } from "./hosts/tally-bridge-authority";

export interface LocalConnectorResolverInput {
  id: string;
  tenantId: string;
  provider: string;
  actor: string;
  credentials: Credentials;
  intent?: TallyInvocationIntent;
}
export type LocalConnectorResolver = (input: LocalConnectorResolverInput) => LocalConnectorClient | undefined | Promise<LocalConnectorClient | undefined>;
type ConnectorFactory = (input: LocalConnectorResolverInput & { operationalBusinessId: string }) => LocalConnectorClient | Promise<LocalConnectorClient>;

export class WorkerConnectorRegistry {
  private readonly factories = new Map<string, ConnectorFactory>();
  register(provider: string, factory: ConnectorFactory) {
    const manifest = getAdapter(provider).manifest;
    if (manifest.kind !== "local_connector" || this.factories.has(provider)) throw new Error("Invalid or duplicate worker connector registration");
    this.factories.set(provider, factory);
    return this;
  }
  resolver(db: Db): LocalConnectorResolver {
    return async (input) => {
      const manifest = getAdapter(input.provider).manifest;
      if (manifest.kind !== "local_connector") throw new MutationBlocked("Provider does not declare a local read connector");
      const factory = this.factories.get(input.provider);
      if (!factory) throw new AuthorizationRequired("An authorized local research connector is unavailable");
      const tenant = await withActor(db, input.actor, async (tx) => {
        // Collection/operation authorization is rechecked by its lease holder before and after each call.
        const row = (await tx.query("select operational_business_id, (research.can(id, 'import') or research.can(id, 'manage')) as authorized from research.tenants where id = $1", [input.tenantId])).rows[0];
        if (!row?.authorized) throw new AccessDenied("Research actor has no local collection or connection permission");
        if (!row?.operational_business_id) throw new AccessDenied("Research tenant has no authorized local business binding");
        if (input.id !== "pending") {
          const connection = (await tx.query("select id from research.connections where id=$1 and tenant_id=$2 and provider=$3 and status='active'", [input.id, input.tenantId, input.provider])).rows[0];
          if (!connection) throw new AccessDenied("Local connector connection scope mismatch");
        }
        return row;
      }, "research_worker");
      const client = await factory({ ...input, operationalBusinessId: tenant.operational_business_id });
      if (!client) throw new AuthorizationRequired("Local connector is unavailable");
      return {
        submit: async (task) => {
          if (!manifest.localTasks?.includes(task.kind)) throw new MutationBlocked("Undeclared local read task");
          const out = await client.submit(task);
          return out;
        },
        // Provider-owned channels revalidate task tenant/device/company on every status lookup, including recovery.
        status: (taskId) => client.status(taskId),
      };
    };
  }
}
