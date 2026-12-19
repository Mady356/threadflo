import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import pg from "pg";
import {
  PLATFORM,
  migrationFiles,
  migrationText,
  startCluster,
} from "../security-pg17-harness";
import {
  authenticateResearchDevice,
  createTallyResearchService,
  tallyResearchRoute,
} from "../../lib/bridge/tally-research-service";
import {
  callTallyResearchQueue,
  tallyResearchPool,
} from "../../lib/bridge/tally-research-db";
import { issueAccessToken } from "../../lib/bridge/security";
import type { TallyResearchBinding } from "../../lib/research/hosts/tally-bridge-authority";
import { tallyResearch } from "../../lib/research/adapters/tally";
import { canonicalJson, type JsonValue } from "../../lib/research/json";

const cluster = await startCluster("bridge_transport_review");
if (typeof cluster === "string") throw new Error(cluster);
const db = cluster.client;
process.env.BRIDGE_TOKEN_SECRET = randomBytes(32).toString("hex");
const connection = (user: string) =>
  `postgresql://${user}@127.0.0.1:${cluster.port}/bridge_transport_review`;
const runtime = new pg.Client({
  connectionString: connection("transport_test_runtime"),
});
const cleanup = new pg.Client({
  connectionString: connection("transport_test_cleanup"),
});
const sha = (s: string) => createHash("sha256").update(s).digest("hex");
let fails = 0;
let servicePool: Awaited<ReturnType<typeof tallyResearchPool>> | undefined;
async function check(id: string, title: string, run: () => Promise<void>) {
  try {
    await run();
    console.log(`PASS ${id} ${title}`);
  } catch (e) {
    fails++;
    console.error(`FAIL ${id} ${title}: ${e instanceof Error ? e.stack : e}`);
  }
}

try {
  await db.query(PLATFORM);
  const files = await migrationFiles(true);
  for (const file of files) {
    try {
      await db.query(await migrationText(file));
    } catch (error) {
      throw new Error(`Failed migration ${file.name}`, { cause: error });
    }
  }
  console.log(
    `Applied ${files.length} operational migrations to disposable PostgreSQL`,
  );
  await db.query(`create role transport_test_runtime login; grant bridge_research_runtime to transport_test_runtime;
    create role transport_test_cleanup login; grant bridge_research_cleanup to transport_test_cleanup;`);
  await runtime.connect();
  await cleanup.connect();
  const bus = randomUUID(),
    alien = randomUUID(),
    dev = randomUUID(),
    otherDev = randomUUID(),
    erp = randomUUID(),
    otherErp = randomUUID(),
    grant = randomUUID();
  const guid = "synthetic-company-guid",
    company = "Read-only Company",
    approval = "TEST-TRANSPORT-APPROVAL";
  const token = randomBytes(32).toString("base64url"),
    bearer = `Bearer ${token}`;
  const ref = { erpConnectionId: erp, deviceId: dev, companyGuid: guid };
  const payload = {
    ...ref,
    asOf: "2026-11-27",
    dataset: "vouchers",
    from: 0,
    to: 24,
  };
  const binding: TallyResearchBinding = {
    tenantId: randomUUID(),
    actorId: randomUUID(),
    businessId: bus,
    provider: "tally.bridge",
    intentKind: "collection",
    intentId: randomUUID(),
    connectionId: randomUUID(),
    credentialEpoch: 7,
    approvalId: randomUUID(),
    erpConnectionId: erp,
    deviceId: dev,
    companyGuid: guid,
  };
  const current = new Set([binding.intentId]);
  const bindings = new Map([[binding.intentId, binding]]);
  const invocations = new Map<
    string,
    { binding: TallyResearchBinding; digest: string; exp: number }
  >();
  const authority = {
    async verifyInvocation(proof: string, digest: string) {
      const scope = invocations.get(proof);
      return scope?.digest === digest && scope.exp > Date.now()
        ? scope.binding
        : null;
    },
    async isCurrent(scope: TallyResearchBinding) {
      return (
        current.has(scope.intentId) &&
        canonicalJson(scope as unknown as JsonValue) ===
          canonicalJson(bindings.get(scope.intentId) as unknown as JsonValue)
      );
    },
  };
  process.env.BRIDGE_TALLY_RESEARCH_DATABASE_URL = connection(
    "transport_test_runtime",
  );
  servicePool = await tallyResearchPool();
  const create = () =>
    createTallyResearchService({
      authority,
      rpc: callTallyResearchQueue,
      reference: () => approval,
    });
  let service = create();
  await db.query(
    "insert into businesses(id,name) values ($1,'synthetic A'),($2,'synthetic B')",
    [bus, alien],
  );
  await db.query(
    "insert into bridge_devices(id,business_id,name,secret_hash) values ($1,$2,'fixture device','synthetic-only'),($3,$2,'other device','synthetic-other')",
    [dev, bus, otherDev],
  );
  await db.query(
    `insert into erp_connections(id,business_id,device_id,provider,display_name,status,connection_mode,config)
    values ($1,$2,$3,'tally','fixture','connected','bridge_local_http',$4),($5,$2,$3,'tally','other','connected','bridge_local_http',$4)`,
    [
      erp,
      bus,
      dev,
      { company, companyGuid: guid, host: "127.0.0.1", port: 9000 },
      otherErp,
    ],
  );
  await db.query(
    `insert into bridge_research.grants(id,token_hash,approval_reference,tenant_id,business_id,device_id,erp_connection_id,company_guid,expires_at)
    values ($1,$2,$3,$4,$5,$6,$7,$8,now()+interval '1 hour')`,
    [grant, sha(token), approval, binding.tenantId, bus, dev, erp, guid],
  );

  const mint = (body: unknown, scope = binding, exp = Date.now() + 30_000) => {
    const proof = randomUUID();
    invocations.set(proof, {
      binding: scope,
      digest: sha(canonicalJson(body as JsonValue)),
      exp,
    });
    return proof;
  };
  const invoke = (body: Record<string, unknown>, scope = binding) =>
    service.worker(bearer, mint(body, scope), body);
  const submit = (key: string) => ({
    action: "submit",
    ref,
    kind: "tally.read_collection",
    payload,
    idempotencyKey: sha(key),
  });
  const device = { id: dev, business_id: bus, token_version: 1 };
  const deviceCall = (
    action: string,
    claim: Record<string, string> = {},
    body: Record<string, unknown> = {},
  ) => service.device(device, { action, ...claim, ...body });
  const poll = async () =>
    (await deviceCall("poll")).task as { jobId: string; lease: string };
  const status = (jobId: string) =>
    invoke({
      action: "status",
      ref,
      kind: "tally.read_collection",
      payload,
      jobId,
    });
  const make = async (key: string) => {
    const result = await invoke(submit(key));
    const claim = await poll();
    assert.equal(claim?.jobId, result.jobId);
    return claim;
  };
  const dispatch = async (claim: { jobId: string; lease: string }) => {
    const response = await deviceCall("prepare", claim);
    assert.equal(response.companyGuid, guid);
    assert.deepEqual(response.spec, {
      kind: "tally.read_collection",
      dataset: "vouchers",
      from: 0,
      to: 24,
      asOf: "2026-11-27",
    });
    assert.ok(!Object.hasOwn(response, "xml"));
    assert.deepEqual(await deviceCall("authorize", claim), { ok: true });
  };
  const encode = (xml: string) => ({
    encodedXml: Buffer.from(xml).toString("base64"),
  });
  const resultXml =
    "<ENVELOPE><HEADER><STATUS>1</STATUS></HEADER><BODY><DATA><COLLECTION><VOUCHER><GUID>synthetic-voucher</GUID><MASTERID>11</MASTERID></VOUCHER></COLLECTION></DATA></BODY></ENVELOPE>";
  const pastLease = (jobId: string) =>
    db.query(
      "update bridge_research.jobs set lease_until=now()-interval '1 second' where id=$1",
      [jobId],
    );
  const clear = () => db.query("delete from bridge_research.jobs");
  const cleanupOnce = () => cleanup.query("select bridge_research.prune()");
  const operationalSnapshot = async () => {
    const tables = [
      "sync_jobs",
      "print_jobs",
      "bridge_financial_outbox",
      "sales_events",
      "purchase_entries",
      "inventory_units",
    ];
    const snapshot = [];
    for (const table of tables) {
      const {
        rows: [state],
      } = await db.query(`select count(*)::int as count,
        md5(coalesce(string_agg(to_jsonb(r)::text, ',' order by to_jsonb(r)::text), '')) as contents from public.${table} r`);
      snapshot.push({ table, ...state });
    }
    return snapshot;
  };
  const originalOperationalState = await operationalSnapshot();

  await assert.rejects(
    invoke({ action: "describe", ref }),
    /cleanup_unavailable/,
  );
  await cleanupOnce();
  for (const sql of [
    "select * from bridge_research.jobs",
    "select * from public.erp_connections",
    "select * from public.bridge_devices",
    "select bridge_research.prune()",
  ])
    await assert.rejects(runtime.query(sql), /permission denied/);
  await assert.rejects(
    cleanup.query("select bridge_research.queue('poll','{}')"),
    /permission denied/,
  );
  await db.query("set role service_role");
  await assert.rejects(
    db.query("select bridge_research.queue('poll','{}')"),
    /permission denied/,
  );
  await assert.rejects(
    db.query("select * from bridge_research.jobs"),
    /permission denied/,
  );
  await db.query("reset role");
  await assert.rejects(
    createTallyResearchService({ reference: () => approval }).worker(
      bearer,
      "unverified",
      { action: "describe", ref },
    ),
    /independent_authority_unavailable/,
  );
  assert.equal(
    (
      await tallyResearchRoute("worker")(
        new Request("https://bridge.invalid", { method: "POST", body: "{}" }),
      )
    ).status,
    404,
  );

  await check("T01", "wrong operational business refused", async () => {
    const other = {
      ...binding,
      businessId: alien,
      tenantId: randomUUID(),
      intentId: randomUUID(),
    };
    bindings.set(other.intentId, other);
    current.add(other.intentId);
    await assert.rejects(invoke(submit("business"), other), /scope_mismatch/);
    await assert.rejects(
      invoke({ ...submit("spoof"), actorId: randomUUID() }),
      /invalid_request/,
    );
    await assert.rejects(
      invoke({ ...submit("spoof"), businessId: alien }),
      /invalid_request/,
    );
  });
  await check("T02", "wrong Bridge device refused", async () => {
    await assert.rejects(
      invoke({
        ...submit("other-device"),
        ref: { ...ref, deviceId: otherDev },
        payload: { ...payload, deviceId: otherDev },
      }),
      /scope_mismatch/,
    );
    assert.equal(
      (await service.device({ ...device, id: otherDev }, { action: "poll" }))
        .task,
      null,
    );
    const access = issueAccessToken(device);
    assert.deepEqual(
      authenticateResearchDevice(`Bearer ${access.token}`),
      device,
    );
    assert.equal(
      authenticateResearchDevice(
        `Bearer ${access.token}`,
        Date.parse(access.expiresAt),
      ),
      null,
    );
    assert.equal(
      authenticateResearchDevice(`Bearer ${access.token.slice(0, -3)}AAA`),
      null,
    );
  });
  await check("T03", "wrong company GUID refused", async () => {
    await assert.rejects(
      invoke({
        ...submit("company"),
        ref: { ...ref, companyGuid: "other" },
        payload: { ...payload, companyGuid: "other" },
      }),
      /scope_mismatch/,
    );
  });
  await check("T04", "unauthorized ERP connection refused", async () => {
    await assert.rejects(
      invoke({
        ...submit("erp"),
        ref: { ...ref, erpConnectionId: otherErp },
        payload: { ...payload, erpConnectionId: otherErp },
      }),
      /scope_mismatch/,
    );
  });
  await check(
    "T05",
    "expired authority and unbound action refused",
    async () => {
      const body = submit("expiry");
      await assert.rejects(
        service.worker(bearer, mint(body, binding, Date.now() - 1000), body),
        /scope_mismatch/,
      );
      await assert.rejects(
        service.worker(bearer, mint(submit("different")), body),
        /scope_mismatch/,
      );
      await assert.rejects(service.worker(bearer, null, body), /unauthorized/);
    },
  );
  await check(
    "T06",
    "revoked grants and running researcher authority refused",
    async () => {
      const claim = await make("revoked-requester");
      await dispatch(claim);
      current.clear();
      await assert.rejects(
        deviceCall("complete", claim, encode(resultXml)),
        /scope_mismatch/,
      );
      await assert.rejects(status(claim.jobId), /scope_mismatch/);
      current.add(binding.intentId);
      await db.query(
        "update bridge_research.grants set revoked_at=now() where id=$1",
        [grant],
      );
      assert.equal(await status(claim.jobId), null);
      await db.query(
        "update bridge_research.grants set revoked_at=null where id=$1",
        [grant],
      );
      await clear();
    },
  );
  await check("T07", "research-supplied XML refused", async () => {
    await assert.rejects(
      invoke({ ...submit("xml"), payload: { ...payload, xml: resultXml } }),
      /invalid_request/,
    );
    await assert.rejects(
      invoke({ ...submit("xml"), ref: { ...ref, xml: resultXml } }),
      /invalid_request/,
    );
  });
  await check(
    "T08",
    "posting, invalid ranges and unsupported datasets refused",
    async () => {
      await assert.rejects(
        invoke({ ...submit("import"), kind: "tally.post_voucher" }),
        /invalid_request/,
      );
      await assert.rejects(
        invoke({ ...submit("window"), payload: { ...payload, to: 1200 } }),
        /invalid_request/,
      );
      await assert.rejects(
        invoke({
          ...submit("dataset"),
          payload: { ...payload, dataset: "__proto__" },
        }),
        /invalid_request/,
      );
    },
  );
  await check("T09", "network/config override refused at the API", async () => {
    for (const value of [
      { host: "fixture.invalid" },
      { port: 80 },
      { url: "http://fixture.invalid" },
      { company: "other" },
    ])
      await assert.rejects(
        invoke({ ...submit("target"), payload: { ...payload, ...value } }),
        /invalid_request/,
      );
  });
  await check(
    "T10",
    "read accepted only with live proof, lease and digest",
    async () => {
      const claim = await make("valid");
      await assert.rejects(
        deviceCall("complete", claim, encode(resultXml)),
        /scope_mismatch/,
      );
      await dispatch(claim);
      await assert.rejects(deviceCall("authorize", claim), /scope_mismatch/);
      const nativeXml = "\uFEFF" + resultXml;
      assert.deepEqual(await deviceCall("complete", claim, encode(nativeXml)), {
        ok: true,
      });
      const result = await status(claim.jobId);
      assert.equal(result.sha256, sha(nativeXml));
      assert.equal(
        Buffer.from(result.encodedXml, "base64").toString(),
        nativeXml,
      );
      await clear();
    },
  );
  await check(
    "T11",
    "duplicate submission and identical result are idempotent",
    async () => {
      const body = submit("repeat");
      const [first, second] = await Promise.all([invoke(body), invoke(body)]);
      assert.deepEqual(first, second);
      const claim = await poll();
      await dispatch(claim);
      await deviceCall("complete", claim, encode(resultXml));
      assert.deepEqual(await deviceCall("complete", claim, encode(resultXml)), {
        ok: true,
      });
      await assert.rejects(
        deviceCall(
          "complete",
          claim,
          encode(resultXml.replace(">11<", ">12<")),
        ),
        /scope_mismatch/,
      );
      await clear();
    },
  );
  await check("T12", "expired lease cannot complete", async () => {
    const claim = await make("lease");
    await dispatch(claim);
    await pastLease(claim.jobId);
    await assert.rejects(
      deviceCall("complete", claim, encode(resultXml)),
      /scope_mismatch/,
    );
    await clear();
  });
  await check(
    "T13",
    "old lease cannot overwrite newer lease result",
    async () => {
      const prior = await make("stale");
      await dispatch(prior);
      await pastLease(prior.jobId);
      const next = await poll();
      assert.equal(prior.jobId, next.jobId);
      assert.notEqual(prior.lease, next.lease);
      await dispatch(next);
      await deviceCall("complete", next, encode(resultXml));
      await assert.rejects(
        deviceCall("complete", prior, encode(resultXml)),
        /scope_mismatch/,
      );
      await clear();
    },
  );
  await check(
    "T14",
    "simulated device restart and lost upload recover by lease",
    async () => {
      const old = await make("agent-restart");
      await dispatch(old);
      await pastLease(old.jobId);
      service = create();
      const next = await poll();
      await dispatch(next);
      await deviceCall("complete", next, encode(resultXml));
      assert.equal((await status(next.jobId)).state, "done");
      await clear();
    },
  );
  await check(
    "T15",
    "recreated worker/Bridge client reads pending and completed job",
    async () => {
      const original = await invoke(submit("worker-restart"));
      service = create();
      assert.equal((await status(original.jobId)).state, "queued");
      const claim = await poll();
      await dispatch(claim);
      await deviceCall("complete", claim, encode(resultXml));
      service = create();
      assert.equal((await status(original.jobId)).state, "done");
      await clear();
    },
  );
  await check("T16", "offline device and unavailable Tally retry", async () => {
    const pending = await invoke(submit("offline"));
    assert.equal((await status(pending.jobId)).state, "queued");
    const claim = await poll();
    await dispatch(claim);
    await deviceCall("complete", claim, { errorCode: "tally_unavailable" });
    assert.equal((await status(pending.jobId)).state, "queued");
    await db.query(
      "update bridge_research.jobs set available_at=now() where id=$1",
      [pending.jobId],
    );
    const next = await poll();
    assert.notEqual(claim.lease, next.lease);
    await dispatch(next);
    await deviceCall("complete", next, encode(resultXml));
    assert.equal((await status(pending.jobId)).state, "done");
    await clear();
  });
  await check("T17", "company drift cannot store evidence", async () => {
    const changed = await make("changed");
    await dispatch(changed);
    await deviceCall("complete", changed, { errorCode: "source_changed" });
    assert.deepEqual(await status(changed.jobId), {
      state: "failed",
      xml: null,
      sha256: null,
      errorCode: "source_changed",
    });
    const later = await make("changed-config");
    await dispatch(later);
    await db.query(
      "update erp_connections set config=jsonb_set(config,'{companyGuid}','\"changed\"') where id=$1",
      [erp],
    );
    await assert.rejects(
      deviceCall("complete", later, encode(resultXml)),
      /scope_mismatch/,
    );
    await db.query(
      "update erp_connections set config=jsonb_set(config,'{companyGuid}',to_jsonb($2::text)) where id=$1",
      [erp, guid],
    );
    const page = await tallyResearch.fetchPage(
      {
        connection: {
          id: binding.connectionId,
          tenantId: binding.tenantId,
          externalAccountId: guid,
          host: null,
        },
        credentials: {},
        http: async () => {
          throw new Error("Unexpected network request");
        },
        local: {
          submit: async () => {
            throw new Error("Unexpected new task");
          },
          status: async () => ({ state: "failed", error: "source_changed" }),
        },
      },
      {
        dataset: "vouchers",
        mode: "full",
        cursor: {
          p: "win",
          from: 0,
          w: 24,
          start: { count: 1, maxId: 11, versionTotal: "1" },
          task: changed.jobId,
        },
        pageSize: 24,
        positionKey: "drift",
      },
    );
    assert.deepEqual(page.records, []);
    assert.equal(page.nextCursor, null);
    assert.ok(page.sourceChanged);
    await clear();
  });
  await check(
    "T18",
    "malformed, unrelated, out-of-window and oversized XML refuse storage",
    async () => {
      const cases = [
        "<broken>",
        resultXml.replace("synthetic-voucher", "synthetic\0voucher"),
        resultXml.replaceAll("VOUCHER", "LEDGER"),
        resultXml.replace(">11<", ">77<"),
        "a".repeat(2_000_001),
      ];
      for (const [index, bad] of cases.entries()) {
        const claim = await make(`bad-${index}`);
        await dispatch(claim);
        await deviceCall("complete", claim, encode(bad));
        assert.deepEqual(await status(claim.jobId), {
          state: "failed",
          xml: null,
          sha256: null,
          errorCode: bad.length > 2_000_000 ? "oversized" : "malformed",
        });
        assert.equal(
          (
            await db.query(
              "select reply_xml from bridge_research.jobs where id=$1",
              [claim.jobId],
            )
          ).rows[0].reply_xml,
          null,
        );
      }
      await clear();
    },
  );
  await check(
    "T19",
    "independent cleanup role removes expired and revoked results",
    async () => {
      const old = await make("prune");
      await dispatch(old);
      await deviceCall("complete", old, encode(resultXml));
      const more = await make("revoked-prune");
      await dispatch(more);
      await deviceCall("complete", more, encode(resultXml));
      await db.query(
        "update bridge_research.jobs set expires_at=now()-interval '1 second' where id=$1",
        [old.jobId],
      );
      assert.equal(await status(old.jobId), null);
      await db.query(
        "update bridge_research.grants set revoked_at=now() where id=$1",
        [grant],
      );
      try {
        assert.match(
          execFileSync(
            process.execPath,
            ["--import", "tsx", "scripts/research/tally-bridge-cleanup.mts"],
            {
              encoding: "utf8",
              env: {
                ...process.env,
                BRIDGE_TALLY_RESEARCH_CLEANUP_DATABASE_URL: connection(
                  "transport_test_cleanup",
                ),
              },
            },
          ),
          /"deletedExpiredResults":2/,
        );
        assert.equal(
          (
            await db.query(
              "select count(*)::int as count from bridge_research.jobs",
            )
          ).rows[0].count,
          0,
        );
      } finally {
        await db.query(
          "update bridge_research.grants set revoked_at=null where id=$1",
          [grant],
        );
      }
      await db.query(
        "update bridge_research.cleanup_status set checked_at=now()-interval '4 minutes'",
      );
      await assert.rejects(
        invoke({ action: "describe", ref }),
        /cleanup_unavailable/,
      );
      await cleanupOnce();
    },
  );
  await check(
    "T20",
    "disconnect, epoch rotation and device unpair stop collection",
    async () => {
      const claim = await make("disconnect");
      await dispatch(claim);
      current.clear();
      await assert.rejects(status(claim.jobId), /scope_mismatch/);
      current.add(binding.intentId);
      await db.query(
        "update bridge_devices set revoked_at=now(),token_version=token_version+1 where id=$1",
        [dev],
      );
      await assert.rejects(
        deviceCall("complete", claim, encode(resultXml)),
        /scope_mismatch/,
      );
      assert.equal(await status(claim.jobId), null);
      await db.query("update bridge_devices set revoked_at=null where id=$1", [
        dev,
      ]);
      await assert.rejects(
        deviceCall("complete", claim, encode(resultXml)),
        /scope_mismatch/,
      );
      await clear();
    },
  );
  await check(
    "T21",
    "operational rows unchanged after transport tests",
    async () => {
      assert.deepEqual(await operationalSnapshot(), originalOperationalState);
      assert.equal(
        (
          await db.query(
            "select count(*)::int as n from public.erp_connections",
          )
        ).rows[0].n,
        2,
      );
    },
  );
  if (fails) process.exitCode = 1;
} finally {
  await servicePool?.end().catch(() => undefined);
  await cleanup.end().catch(() => undefined);
  await runtime.end().catch(() => undefined);
  await cluster.stop();
}
