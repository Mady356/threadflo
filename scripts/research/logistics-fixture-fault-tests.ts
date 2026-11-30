/** Local fixture faults through the provider parser shared by synthetic adapters. */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AdapterContext, SourceRecordInput } from "../../lib/research/contract";
import { RateLimited } from "../../lib/research/contract";
import { syntheticShiprocket } from "../../lib/research/adapters/shiprocket";
import { syntheticDelhivery } from "../../lib/research/adapters/delhivery";
import { createLogisticsFixtureTransport } from "../../lib/research/simulators/logistics";
import { createGuardedHttp } from "../../lib/research/http";
import { canonicalJson, changedPaths, payloadHash } from "../../lib/research/json";
import { shiprocketFixtureCredentials } from "./shiprocket-fixtures";
import { delhiveryFixtureCredentials } from "./delhivery-fixtures";

async function run() {
  const dir = mkdtempSync(join(tmpdir(), "threadflo-logistics-edited-"));
  const faultsFile = join(dir, "faults.json");
  const originalFaultsFile = process.env.RESEARCH_DEV_FAULTS_FILE;
  process.env.RESEARCH_DEV_FAULTS_FILE = faultsFile;
  const setFaults = (logistics: Record<string, unknown>) => writeFileSync(faultsFile, JSON.stringify({ logistics }));
  const contexts = () => {
    const fixture = createLogisticsFixtureTransport();
    const context = (provider: "shiprocket" | "delhivery"): AdapterContext => ({
      connection: { id: `fixture-${provider}`, tenantId: "tenant-a", externalAccountId: provider === "shiprocket" ? "SYN-SR-A" : "SYN-DELHIVERY-A", host: null },
      credentials: provider === "shiprocket" ? shiprocketFixtureCredentials() : delhiveryFixtureCredentials(),
      http: createGuardedHttp(provider === "shiprocket" ? syntheticShiprocket.manifest : syntheticDelhivery.manifest, fixture.transport),
    });
    return { shiprocket: context("shiprocket"), delhivery: context("delhivery") };
  };
  const read = async (ctx: ReturnType<typeof contexts>) => {
    const shipment = await syntheticShiprocket.fetchRecord!(ctx.shiprocket, "shipments", "9007199254740993");
    const order = await syntheticShiprocket.fetchRecord!(ctx.shiprocket, "orders", "1001");
    const tracking = await syntheticDelhivery.fetchRecord!(ctx.delhivery, "known_awb_tracking", "1234567890123");
    assert(shipment && order && tracking);
    return { shipment, order, tracking };
  };
  const hashes = (records: Awaited<ReturnType<typeof read>>) => Object.fromEntries(Object.entries(records).map(([key, value]) => [key, payloadHash(value.payload)]));
  const identity = (record: SourceRecordInput) => ({ externalId: record.externalId, objectType: record.objectType, provenance: record.provenance });

  try {
    setFaults({});
    const ctx = contexts();
    const base = await read(ctx);
    assert.deepEqual(hashes(await read(ctx)), hashes(base));
    console.log("PASS LF01 Unedited repeat observations have stable source hashes");

    setFaults({ edited: true });
    const edited = await read(ctx);
    for (const key of ["shipment", "order", "tracking"] as const) {
      assert.deepEqual(identity(edited[key]), identity(base[key]));
      assert.notEqual(payloadHash(edited[key].payload), payloadHash(base[key].payload));
    }
    assert.deepEqual(changedPaths(base.shipment.payload, edited.shipment.payload), ["freight_charges"]);
    assert.deepEqual(changedPaths(base.tracking.payload, edited.tracking.payload), ["Shipment.ExpectedDeliveryDate"]);
    const order = edited.order.payload as Record<string, unknown>;
    assert.equal(order.channel_order_id, "gid://shopify/Order/7001");
    console.log("PASS LF02 Source corrections change payloads without changing identity, order links, scans or cohort");

    assert.deepEqual(hashes(await read(ctx)), hashes(edited));
    assert.deepEqual(hashes(await read(contexts())), hashes(edited));
    setFaults({ edited: "true" });
    assert.deepEqual(hashes(await read(ctx)), hashes(base));
    setFaults({});
    assert.deepEqual(hashes(await read(ctx)), hashes(base));
    console.log("PASS LF03 Edited content stays stable across repeats and worker recreation; clearing restores originals");

    setFaults({ rateLimit: true, edited: true });
    for (const active of [ctx, contexts()]) {
      await assert.rejects(read(active), RateLimited);
      await assert.rejects(syntheticDelhivery.fetchRecord!(active.delhivery, "known_awb_tracking", "1234567890123"), RateLimited);
    }
    setFaults({ edited: true });
    assert.deepEqual(hashes(await read(ctx)), hashes(edited));
    assert.deepEqual(hashes(await read(contexts())), hashes(edited));
    console.log("PASS LF04 Rate-limit precedence and recovery preserve the persisted edit state");
    console.log(canonicalJson({ synthetic: true, passed: 4, realNetworkRequests: 0, sourceFields: { shiprocket: "freight_charges", delhivery: "Shipment.ExpectedDeliveryDate" } }));
  } finally {
    if (originalFaultsFile === undefined) delete process.env.RESEARCH_DEV_FAULTS_FILE;
    else process.env.RESEARCH_DEV_FAULTS_FILE = originalFaultsFile;
    rmSync(dir, { recursive: true, force: true });
  }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
