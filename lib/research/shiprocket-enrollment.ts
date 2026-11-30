/** Transient worker-side login. Passwords never enter the persisted operation queue. */
import { assertLoginRole, withActor, type Db } from "./db";
import { AccessDenied } from "./contract";
import { assertLiveRecorded } from "./gate";
import { createGuardedHttp, pinnedHttpsTransport, type Transport } from "./http";
import { requestConnect } from "./connections";
import { authenticateShiprocket, authenticateSyntheticShiprocket, shiprocket, syntheticShiprocket, type ShiprocketLoginInput } from "./adapters/shiprocket";

export async function enrollShiprocketInWorker(input: {
  db: Db; actor: string; tenantId: string; login: ShiprocketLoginInput;
  synthetic?: boolean; transport?: Transport;
}) {
  await assertLoginRole(input.db, "worker");
  const adapter = input.synthetic ? syntheticShiprocket : shiprocket;
  // Authorization and the closed live gate are checked before the login operation.
  const authorize = () => withActor(input.db, input.actor, async tx => {
    if (!(await tx.query("select research.can($1,'manage') as ok", [input.tenantId])).rows[0].ok) throw new AccessDenied("Shiprocket enrollment requires the tenant manage grant");
    await assertLiveRecorded(tx, adapter.manifest, input.tenantId, !!input.transport && input.transport !== pinnedHttpsTransport);
  }, "research_worker");
  const transport = input.transport ?? pinnedHttpsTransport;
  const http = createGuardedHttp(adapter.manifest, async (...args) => {
    await authorize();
    return transport(...args);
  });
  const authenticate = input.synthetic ? authenticateSyntheticShiprocket : authenticateShiprocket;
  try {
    const tokenOnly = await authenticate({ http }, input.login);
    await authorize();
    // The standard queue receives only the returned token, company ID and explicit exception reference.
    return await requestConnect(input.db, input.actor, { tenantId: input.tenantId, provider: adapter.manifest.id, credentials: tokenOnly.credentials });
  } finally {
    // JS strings cannot be guaranteed zeroized; discard the password reference promptly.
    input.login.password = "";
  }
}
