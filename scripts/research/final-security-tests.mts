import assert from "node:assert/strict";
import {
  createHash,
  generateKeyPairSync,
  randomBytes,
  randomUUID,
  sign,
} from "node:crypto";
import {
  bindResearchIdentity,
  createResearchPool,
  migrate,
  withActor,
  type Tx,
} from "../../lib/research/db";
import { createIdentityBroker } from "../../lib/research/identity";
import { startCluster } from "../security-pg17-harness";

const cluster = await startCluster("research_final_security");
if (typeof cluster === "string") throw new Error(cluster);
const url = (username: string) =>
  `postgresql://${username}@127.0.0.1:${cluster.port}/research_final_security`;
const owner = createResearchPool(url("postgres"));
const web = createResearchPool(url("research_web"));
const worker = createResearchPool(url("research_collector"));
const broker = createResearchPool(url("research_test_broker"));
let failures = 0;
const check = async (id: string, title: string, fn: () => Promise<void>) => {
  try {
    await fn();
    console.log(`PASS ${id} ${title}`);
  } catch (error) {
    failures++;
    console.error(`FAIL ${id} ${title}`, error);
  }
};

try {
  await migrate(owner); // Deliberately no trusted fixture identity mode.
  await owner.query(
    "create role research_test_broker login; grant research_identity_broker to research_test_broker",
  );
  const first = randomUUID(),
    second = randomUUID(),
    third = randomUUID();
  const tenant = randomUUID(),
    foreignTenant = randomUUID();
  const actor = randomUUID(),
    foreignActor = randomUUID(),
    exportActor = randomUUID();
  const c1 = randomUUID(),
    c2 = randomUUID(),
    ds = randomUUID(),
    ds2 = randomUUID();
  const source = randomUUID(),
    version = randomUUID(),
    document = randomUUID(),
    run = randomUUID(),
    run2 = randomUUID();
  const provider = "synthetic.storefront";
  const marker = "do-not-disclose@example.test";
  await owner.query(
    "insert into research.researchers(id,external_user_id,display_name) values ($1,$2,'First'),($3,$4,'Second'),($5,$6,'Exporter')",
    [actor, first, foreignActor, second, exportActor, third],
  );
  await owner.query(
    "insert into research.tenants(id,label,consent_reference,consent_recorded_at) values ($1,'A','fixture',now()),($2,'B','fixture',now())",
    [tenant, foreignTenant],
  );
  await owner.query(
    `insert into research.grants(researcher_id,tenant_id,scopes,granted_by,reason) values
    ($1,$2,'{read,import,manage,sensitive,export,delete}','test','test'),
    ($3,$4,'{read,import}','test','test'),($5,$2,'{read,export}','test','test')`,
    [actor, tenant, foreignActor, foreignTenant, exportActor],
  );
  await owner.query(
    `insert into research.connections(id,tenant_id,provider,adapter_version,contract_version,external_account_id,display_name,auth_method,created_by)
    values ($1,$2,$3,'1','1','one','test','oauth2',$4),($5,$6,$3,'1','1','two','test','oauth2',$7)`,
    [c1, tenant, provider, actor, c2, foreignTenant, foreignActor],
  );
  await owner.query(
    "insert into research.datasets(id,tenant_id,connection_id,dataset_key,descriptor) values ($1,$2,$3,'orders','{}'),($4,$5,$6,'orders','{}')",
    [ds, tenant, c1, ds2, foreignTenant, c2],
  );
  await owner.query(
    `insert into research.source_records(id,tenant_id,connection_id,dataset_id,object_type,external_id) values ($1,$2,$3,$4,'order','order-1')`,
    [source, tenant, c1, ds],
  );
  await owner.query(
    `insert into research.record_versions(id,tenant_id,record_id,version_no,completeness,completeness_rank,payload,payload_hash,payload_bytes,provenance)
    values ($1,$2,$3,1,'detail',3,$4,'hash',10,$5)`,
    [
      version,
      tenant,
      source,
      { id: "ORDER-13800000000000", email: marker, kind: "test" },
      { email: marker },
    ],
  );
  await owner.query(
    `update research.source_records set current_version_id=$1 where id=$2`,
    [version, source],
  );
  await owner.query(
    `insert into research.documents(id,tenant_id,connection_id,record_id,filename,media_type,sha256,byte_size,content,origin,extraction_status,uploaded_by)
    values ($1,$2,$3,$4,'fixture.txt','text/plain','testhash',1,$5,'provider','not_extracted',$6)`,
    [document, tenant, c1, source, Buffer.from(marker), actor],
  );

  const { privateKey, publicKey } = generateKeyPairSync("ec", {
    namedCurve: "prime256v1",
  });
  const origin = "https://identity-fixture.invalid";
  const jwk = {
    ...publicKey.export({ format: "jwk" }),
    kid: "test-only",
    alg: "ES256",
    use: "sig",
  };
  const fetchKeys: typeof fetch = async (input) => {
    assert.equal(String(input), `${origin}/auth/v1/.well-known/jwks.json`);
    return Response.json({ keys: [jwk] });
  };
  const issue = createIdentityBroker(
    broker,
    origin,
    "synthetic-public-project-key",
    fetchKeys,
  );
  const jwt = (sub: string, extra: Record<string, unknown> = {}) => {
    const now = Math.floor(Date.now() / 1000);
    const encode = (v: unknown) =>
      Buffer.from(JSON.stringify(v)).toString("base64url");
    const data = [
      encode({ alg: "ES256", kid: jwk.kid }),
      encode({
        sub,
        iat: now,
        exp: now + 120,
        iss: `${origin}/auth/v1`,
        aud: "authenticated",
        role: "authenticated",
        session_id: randomUUID(),
        aal: "aal1",
        ...extra,
      }),
    ].join(".");
    return `${data}.${sign("sha256", Buffer.from(data), { key: privateKey, dsaEncoding: "ieee-p1363" }).toString("base64url")}`;
  };
  const act = (fn: (tx: Tx) => Promise<void>, id = actor, sub = first) =>
    withActor(
      bindResearchIdentity(web, () => issue(jwt(sub))),
      id,
      fn,
    );
  const ownerWorker = (id: string, fn: (tx: Tx) => Promise<void>) =>
    withActor(worker, id, fn, "research_worker");
  const deny = (fn: (tx: Tx) => Promise<unknown>) =>
    assert.rejects(
      act(async (tx) => {
        await fn(tx);
      }),
      { code: "42501" },
    );

  await check(
    "S01",
    "web GUC and arbitrary lookup cannot authenticate",
    async () => {
      await withActor(web, actor, async (tx) => {
        assert.equal(
          (
            await tx.query(
              "select research.actor() as id,research.researcher_for($1) as lookup",
              [first],
            )
          ).rows[0].id,
          null,
        );
        assert.equal(
          (await tx.query("select research.researcher_for($1) as id", [first]))
            .rows[0].id,
          null,
        );
        assert.equal(
          (await tx.query("select id from research.tenants")).rowCount,
          0,
        );
      });
      await assert.rejects(
        web.query(
          "select research.issue_actor_ticket($1,$2,now()+interval '5 seconds')",
          [first, "1".repeat(64)],
        ),
        { code: "42501" },
      );
      await act(async (tx) => {
        assert.equal(
          (await tx.query("select research.actor() as id")).rows[0].id,
          actor,
        );
      });
    },
  );
  await check(
    "S02",
    "signature, issuer and audience are independently checked",
    async () => {
      const parts = jwt(first).split(".");
      const invalidSignature = Buffer.from(parts[2], "base64url");
      invalidSignature[0] ^= 1;
      assert.equal(
        await issue(
          `${parts[0]}.${parts[1]}.${invalidSignature.toString("base64url")}`,
        ),
        null,
      );
      assert.equal(
        await issue(jwt(first, { iss: "https://other.invalid/auth/v1" })),
        null,
      );
      assert.equal(await issue(jwt(first, { aud: "another-audience" })), null);
    },
  );
  await check(
    "S03",
    "expired signing claims and disabled researchers are refused",
    async () => {
      assert.equal(await issue(jwt(first, { exp: 1 })), null);
      const saved = await issue(jwt(first));
      assert.ok(saved);
      await owner.query(
        "update research.researchers set disabled_at=now() where id=$1",
        [actor],
      );
      try {
        assert.equal(await issue(jwt(first)), null);
        assert.equal(
          (
            await web.query("select research.activate_actor_ticket($1) as id", [
              saved.ticket,
            ])
          ).rows[0].id,
          null,
        );
      } finally {
        await owner.query(
          "update research.researchers set disabled_at=null where id=$1",
          [actor],
        );
      }
      await owner.query(
        "update research.grants set revoked_at=now() where researcher_id=$1",
        [actor],
      );
      try {
        await act(async (tx) => {
          assert.equal(
            (await tx.query("select research.can($1,'read') as ok", [tenant]))
              .rows[0].ok,
            false,
          );
        });
      } finally {
        await owner.query(
          "update research.grants set revoked_at=null where researcher_id=$1",
          [actor],
        );
      }
    },
  );
  await check(
    "S04",
    "verified researcher cannot substitute another tenant or researcher",
    async () => {
      await act(async (tx) => {
        assert.equal(
          (
            await tx.query("select id from research.tenants where id=$1", [
              foreignTenant,
            ])
          ).rowCount,
          0,
        );
      });
      await assert.rejects(
        act(async () => {}, foreignActor, first),
        { code: "access_denied" },
      );
    },
  );
  await check(
    "S05",
    "ticket is single-use after commit and bound to transaction; foreign intent refused",
    async () => {
      const token = await issue(jwt(first));
      assert.ok(token);
      assert.equal(
        (
          await web.query("select research.activate_actor_ticket($1) as id", [
            token.ticket,
          ])
        ).rows[0].id,
        actor,
      );
      assert.equal(
        (
          await web.query("select research.activate_actor_ticket($1) as id", [
            token.ticket,
          ])
        ).rows[0].id,
        null,
      );
      assert.equal(
        (await web.query("select research.actor() as id")).rows[0].id,
        null,
      );
      const expired = randomBytes(32).toString("base64url");
      await owner.query(
        "insert into research.actor_tickets values ($1,$2,now()-interval '1 second')",
        [createHash("sha256").update(expired).digest("hex"), actor],
      );
      assert.equal(
        (
          await web.query("select research.activate_actor_ticket($1) as id", [
            expired,
          ])
        ).rows[0].id,
        null,
      );
      await deny((tx) =>
        tx.query(
          "insert into research.import_runs(tenant_id,connection_id,dataset_id,mode,requested_by) values ($1,$2,$3,'full',$4)",
          [tenant, c1, ds2, actor],
        ),
      );
    },
  );
  await check(
    "S06",
    "web cannot insert provider records or pre-complete a run",
    async () => {
      await deny((tx) =>
        tx.query(
          "insert into research.source_records(tenant_id,connection_id,dataset_id,object_type,external_id) values ($1,$2,$3,'order','forge')",
          [tenant, c1, ds],
        ),
      );
      await deny((tx) =>
        tx.query(
          "insert into research.import_runs(tenant_id,connection_id,dataset_id,mode,status,requested_by) values ($1,$2,$3,'full','completed',$4)",
          [tenant, c1, ds, actor],
        ),
      );
    },
  );
  await check("S07", "web cannot forge versions or observations", async () => {
    await deny((tx) =>
      tx.query(
        "insert into research.record_versions(tenant_id,record_id,version_no,completeness,completeness_rank,payload,payload_hash,payload_bytes) values ($1,$2,2,'detail',3,'{}','forged',2)",
        [tenant, source],
      ),
    );
    await deny((tx) =>
      tx.query(
        "insert into research.record_observations(tenant_id,record_id,version_id,run_id) values ($1,$2,$3,$4)",
        [tenant, source, version, run],
      ),
    );
  });
  await check(
    "S08",
    "web cannot insert checkpoints or advance completion pointers",
    async () => {
      await act(async (tx) => {
        await tx.query(
          "insert into research.import_runs(id,tenant_id,connection_id,dataset_id,mode,requested_by) values ($1,$2,$3,$4,'full',$5)",
          [run, tenant, c1, ds, actor],
        );
      });
      await deny((tx) =>
        tx.query(
          "insert into research.import_checkpoints(run_id,tenant_id,seq,cursor_hash,record_count,page_hash) values ($1,$2,1,'x',1,'x')",
          [run, tenant],
        ),
      );
      await deny((tx) =>
        tx.query(
          "update research.import_runs set status='completed' where id=$1",
          [run],
        ),
      );
      await deny((tx) =>
        tx.query(
          "update research.datasets set last_complete_run_id=$1 where id=$2",
          [run, ds],
        ),
      );
    },
  );
  await check("S09", "an upload cannot claim provider provenance", async () => {
    await deny((tx) =>
      tx.query(
        "insert into research.documents(tenant_id,connection_id,filename,media_type,sha256,byte_size,content,origin,extraction_status,uploaded_by) values ($1,$2,'x','text/plain','y',1,$3,'upload','not_extracted',$4)",
        [tenant, c1, Buffer.from("x"), actor],
      ),
    );
    const { ingestFile } = await import("../../lib/research/files/ingest");
    const uploaded = await ingestFile(
      bindResearchIdentity(web, () => issue(jwt(first))),
      actor,
      {
        tenantId: tenant,
        filename: "x.json",
        bytes: Buffer.from('{"id":"TEST-7"}'),
      },
    );
    assert.equal(
      (
        await owner.query("select origin from research.documents where id=$1", [
          uploaded.documentId,
        ])
      ).rows[0].origin,
      "upload",
    );
  });
  await check(
    "S10",
    "raw columns denied and default masked projection retains legitimate identifier",
    async () => {
      for (const sql of [
        "select payload from research.record_versions",
        "select provenance from research.record_observations",
      ])
        await deny((tx) => tx.query(sql));
      await act(
        async (tx) => {
          const v = (
            await tx.query("select research.version_data($1,'payload') as v", [
              version,
            ])
          ).rows[0].v;
          assert.match(v.email, /^‹masked/);
          assert.equal(v.kind, "test");
          assert.equal(v.id, "ORDER-13800000000000");
        },
        exportActor,
        third,
      );
    },
  );
  await check("S11", "original bytes are role and tenant fenced", async () => {
    await deny((tx) => tx.query("select content from research.documents"));
    await act(
      async (tx) => {
        assert.equal(
          (
            await tx.query("select * from research.original_document($1)", [
              document,
            ])
          ).rowCount,
          0,
        );
      },
      foreignActor,
      second,
    );
  });
  await check(
    "S12",
    "export cannot replace sensitive authorization",
    async () => {
      await act(
        async (tx) => {
          assert.equal(
            (
              await tx.query("select * from research.original_document($1)", [
                document,
              ])
            ).rowCount,
            0,
          );
          assert.equal(
            (
              await tx.query(
                "select research.version_data($1,'payload',true) as v",
                [version],
              )
            ).rows[0].v,
            null,
          );
        },
        exportActor,
        third,
      );
    },
  );
  await check(
    "S13",
    "sensitive functions record audit events without data",
    async () => {
      await act(async (tx) => {
        assert.equal(
          (
            await tx.query(
              "select research.version_data($1,'payload',true) as v",
              [version],
            )
          ).rows[0].v.email,
          marker,
        );
        assert.equal(
          (
            await tx.query(
              "select content from research.original_document($1)",
              [document],
            )
          ).rows[0].content.toString(),
          marker,
        );
      });
      const { rows } = await owner.query(
        "select action,target,detail from research.audit_events where tenant_id=$1",
        [tenant],
      );
      assert.ok(
        rows.some(
          (row) =>
            row.action === "sensitive_record_viewed" && row.target === source,
        ),
      );
      assert.ok(
        rows.some(
          (row) =>
            row.action === "document_downloaded" && row.target === document,
        ),
      );
      assert.ok(!JSON.stringify(rows).includes(marker));
    },
  );

  const lease = randomUUID(),
    lease2 = randomUUID(),
    fp = "a".repeat(64);
  const reserve = (tx: Tx, c = c1, r = run, l = lease, rev = 0) =>
    tx
      .query(
        "select research.reserve_refresh($1,0,$2,'run',$3,$4,$5) as result",
        [c, rev, r, l, fp],
      )
      .then((q) => q.rows[0].result);
  await owner.query(
    "update research.import_runs set status='running',lease_token=$2,lease_expires_at=now()+interval '2 minutes' where id=$1",
    [run, lease],
  );
  await owner.query(
    "insert into research.import_runs(id,tenant_id,connection_id,dataset_id,mode,status,requested_by,lease_token,lease_expires_at) values ($1,$2,$3,$4,'full','running',$5,$6,now()+interval '2 minutes')",
    [run2, foreignTenant, c2, ds2, foreignActor, lease2],
  );
  let reservation = "";
  await check(
    "S14",
    "parallel collector connections reserve one provider call",
    async () => {
      const result = await Promise.all(
        [1, 2].map(() =>
          withActor(worker, actor, (tx) => reserve(tx), "research_worker"),
        ),
      );
      assert.deepEqual(result.map((r) => r.state).sort(), ["busy", "reserved"]);
      reservation = result.find((r) => r.state === "reserved").id;
    },
  );
  await check(
    "S15",
    "same opaque grant on another tenant fences rotation",
    async () => {
      await ownerWorker(foreignActor, async (tx) => {
        assert.equal((await reserve(tx, c2, run2, lease2)).state, "shared");
      });
    },
  );
  await check(
    "S16",
    "disconnect and expired lease prevent credential writes and preserve uncertainty",
    async () => {
      assert.ok(reservation);
    await owner.query("update research.connections set credential_ciphertext='rs2.fixture' where id=$1",[c1]);
      await act(async (tx) => {
        await tx.query("select research.disconnect_connection($1)", [c1]);
      });
      await ownerWorker(actor, async (tx) => {
        assert.equal(
          (
            await tx.query(
              "select research.finish_refresh($1,$2,'rs2.fixture',null) as ok",
              [reservation, lease],
            )
          ).rows[0].ok,
          false,
        );
      });
      assert.equal(
        (
          await owner.query(
            "select status from research.refresh_attempts where id=$1",
            [reservation],
          )
        ).rows[0].status,
        "uncertain",
      );
      await owner.query(
        "update research.import_runs set lease_expires_at=now()-interval '1 second' where id=$1",
        [run2],
      );
      await ownerWorker(foreignActor, async (tx) => {
        assert.equal((await reserve(tx, c2, run2, lease2)).state, "inactive");
      });
    },
  );
  await check(
    "S17",
    "a failed provider revocation is recorded for cleanup",
    async () => {
      await ownerWorker(actor, async (tx) => {
        const op = (
          await tx.query(
            "select id,lease_token from research.claim_op('fixture',30)",
          )
        ).rows[0];
        assert.ok(op);
        await tx.query("select research.complete_revoke($1,$2,'failed')", [
          op.id,
          op.lease_token,
        ]);
      });
      assert.equal(
        (
          await owner.query(
            "select revoke_state from research.connections where id=$1",
            [c1],
          )
        ).rows[0].revoke_state,
        "failed",
      );
    },
  );
  await check(
    "S22",
    "expired consent denies import and revocation applies independently of grant expiry",
    async () => {
      await owner.query(
        "update research.tenants set consent_expires_at=now()-interval '1 second' where id=$1",
        [tenant],
      );
      await act(async (tx) => {
        assert.equal(
          (await tx.query("select research.can($1,'import') as ok", [tenant]))
            .rows[0].ok,
          false,
        );
      });
      await owner.query(
        "update research.tenants set consent_expires_at=null,consent_revoked_at=now() where id=$1",
        [tenant],
      );
      await act(async (tx) => {
        assert.equal(
          (await tx.query("select research.can($1,'read') as ok", [tenant]))
            .rows[0].ok,
          false,
        );
      });
    },
  );
  if (failures) process.exitCode = 1;
} finally {
  await Promise.all([owner.end(), web.end(), worker.end(), broker.end()]);
  await cluster.stop();
}
