import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import {
  PLATFORM,
  migrationFiles,
  migrationText,
  startCluster,
} from "./vision-real-schema-harness";
import { desktopZohoReview } from "../lib/bridge/zoho/desktop";
import { encryptSecret } from "../lib/integrations/accounting/crypto";
import { type ZohoReviewSession } from "../lib/bridge/zoho/discovery";

async function main() {
  const cluster = await startCluster("threadflo_zoho_device_test");
  if (typeof cluster === "string") throw Error(cluster);
  const db = cluster.client,
    restore = global.fetch;
  const business = randomUUID(),
    actor = randomUUID(),
    device = randomUUID(),
    connection = randomUUID(),
    entity = randomUUID(),
    group = randomUUID(),
    grant = randomUUID(),
    other = randomUUID();
  const ctx = {
    businessId: business,
    userId: actor,
    role: "owner" as const,
    canManage: true,
    canOperate: true,
    businessName: "Fixture",
    userName: "Owner",
  };
  Object.assign(process.env, {
    NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:1",
    NEXT_PUBLIC_SUPABASE_ANON_KEY: "fixture-anon",
    SUPABASE_SERVICE_ROLE_KEY: "fixture-service",
    ACCOUNTING_USE_MEMORY: "0",
    ZOHO_TOKEN_ENCRYPTION_KEY: "isolated-fixture-only",
    SATVASEEKR_APP_ENV: "development",
  });
  const hit: string[] = [];
  let providerCalls = 0,
    providerMode: "ok" | "incomplete" | "revoke" | "wrong-id" = "ok";
  const response = (data: unknown, status = 200) =>
    new Response(JSON.stringify(data), {
      status,
      headers: { "Content-Type": "application/json" },
    });
  try {
    await db.query(PLATFORM);
    for (const file of await migrationFiles(true))
      await db.query(await migrationText(file));
    await db.query(
      "insert into businesses(id,name) values($1,'Device fixture')",
      [business],
    );
    await db.query(
      "insert into auth.users(id,email) values($1,'device-fixture@example.invalid')",
      [actor],
    );
    await db.query(
      "insert into user_profiles(user_id,business_id,role,full_name) values($1,$2,'owner','Fixture owner') on conflict(user_id) do update set business_id=excluded.business_id,role='owner'",
      [actor, business],
    );
    await db.query(
      "insert into business_groups(id,name,auth_business_id,is_demo) values($1,'Fixture group',$2,false)",
      [group, business],
    );
    await db.query(
      "insert into company_entities(id,name,business_group_id) values($1,'Fixture store',$2),($3,'Other store',$2)",
      [entity, group, other],
    );
    await db.query(
      "insert into bridge_devices(id,business_id,name,secret_hash,paired_by) values($1,$2,'Review PC',$3,$4)",
      [device, business, randomUUID(), actor],
    );
    await db.query(
      "insert into accounting_connections(id,business_id,provider,status,provider_organization_id,provider_organization_name,api_domain,accounts_server,connected_at,access_token_ciphertext,encrypted_refresh_token,access_token_expires_at) values($1,$2,'zoho_books','connected',null,null,'https://www.zohoapis.in','https://accounts.zoho.in',now(),$3,$3,now()+interval '1 hour')",
      [connection, business, encryptSecret("local-token-only")],
    );
    const account = {
      account_id: "801",
      account_name: "Sales",
      account_type: "income",
      is_active: true,
    };
    global.fetch = async (input, init = {}) => {
      const req = new Request(input, init),
        u = new URL(req.url);
      if (u.host === "www.zohoapis.in") {
        assert.equal(req.method, "GET");
        if (u.pathname === "/books/v3/organizations") {
          assert.equal(u.searchParams.get("organization_id"), null);
          const page = Number(u.searchParams.get("page"));
          return response({
            code: 0,
            organizations: [
              {
                organization_id: page === 1 ? "300" : "100",
                name: page === 1 ? "Other authorized books" : "Fixture books",
                currency_code: "INR",
              },
            ],
            page_context: { has_more_page: page === 1 },
          });
        }
        assert.equal(u.searchParams.get("organization_id"), "100");
        providerCalls++;
        if (providerMode === "revoke")
          await db.query(
            "update bridge_devices set revoked_at=now() where id=$1",
            [device],
          );
        if (u.pathname.endsWith("/chartofaccounts/801"))
          return response({
            code: 0,
            chart_of_account:
              providerMode === "wrong-id"
                ? { ...account, account_id: "999" }
                : account,
          });
        assert.equal(u.pathname, "/books/v3/chartofaccounts");
        assert.equal(u.searchParams.get("page"), "2");
        return response(
          providerMode === "incomplete"
            ? { code: 0, chartofaccounts: Array(50).fill(account) }
            : {
                code: 0,
                chartofaccounts: [
                  { ...account, private_notes: "private fixture" },
                ],
                page_context: { has_more_page: true },
              },
        );
      }
      assert.equal(u.origin, "http://127.0.0.1:1");
      const table = u.pathname.split("/").at(-1);
      hit.push(String(table));
      if (table === "bridge_zoho_device_review") {
        const p = await req.json();
        try {
          return response(
            (
              await db.query(
                "select bridge_zoho_device_review($1,$2,$3,$4,$5,$6) value",
                [
                  p.p_business,
                  p.p_actor,
                  p.p_device,
                  p.p_grant,
                  p.p_action,
                  p.p_input,
                ],
              )
            ).rows[0].value,
          );
        } catch (e) {
          return response(
            { message: (e as Error).message, code: "P0001" },
            400,
          );
        }
      }
      if (table === "accounting_connections") {
        assert.equal(u.searchParams.get("business_id"), "eq." + business);
        return response(
          (
            await db.query("select * from accounting_connections where id=$1", [
              connection,
            ])
          ).rows[0],
        );
      }
      if (table === "business_groups") {
        assert.equal(u.searchParams.get("auth_business_id"), "eq." + business);
        return response({ id: group, is_demo: false });
      }
      throw Error("Unexpected request " + u.pathname);
    };
    const call = (op: string, p: Record<string, unknown> = {}, id = device) =>
      desktopZohoReview(ctx, id, { operation: op, payload: JSON.stringify(p) });
    assert.equal(await call("session"), null);
    await db.query(
      "insert into bridge_zoho_device_grants(id,device_id,business_id,connection_id,company_entity_id,organizations,connected_at,granted_by) select $1,$2,$3,id,$4,$7::jsonb,connected_at,$5 from accounting_connections where id=$6",
      [
        grant,
        device,
        business,
        entity,
        actor,
        connection,
        JSON.stringify([
          { id: "300", name: "Other authorized books", currency: "INR" },
          { id: "100", name: "Fixture books", currency: "INR" },
        ]),
      ],
    );
    const session = (await call("session")) as ZohoReviewSession;
    assert.equal(session.grant, grant);
    assert.ok(!JSON.stringify(session).includes("token"));
    await assert.rejects(
      call("page", {
        grant,
        revision: session.revision,
        resource: "accounts",
        page: 1,
      }),
    );
    await assert.rejects(
      call("select", {
        grant,
        revision: session.revision,
        organization: "200",
        confirm: true,
      }),
    );
    const selected = (await call("select", {
      grant,
      revision: session.revision,
      organization: "100",
      confirm: true,
    })) as ZohoReviewSession;
    assert.equal(selected.organizationId, "100");
    assert.deepEqual(
      selected.organizations.map((o) => o.id),
      ["100"],
    );
    await assert.rejects(
      call("select", {
        grant,
        revision: selected.revision,
        organization: "300",
        confirm: true,
      }),
    );
    const scope = { grant, revision: selected.revision };
    assert.equal(await call("session", {}, randomUUID()), null);
    await assert.rejects(
      call("configure", { ...scope, enabled: true, confirm: true }),
    );
    await assert.rejects(
      call("page", { ...scope, resource: "payments", page: 1 }),
    );
    const paged = await call("page", {
      ...scope,
      resource: "accounts",
      page: 1,
    });
    assert.deepEqual(paged, {
      rows: [{ id: "801", name: "Sales", type: "income", detail: "income" }],
      next: 2,
    });
    providerMode = "incomplete";
    await assert.rejects(
      call("page", { ...scope, resource: "accounts", page: 1 }),
    );
    providerMode = "ok";
    await assert.rejects(
      call("mapping", {
        ...scope,
        kind: "account",
        key: "sales",
        remoteId: "801",
      }),
    );
    providerMode = "wrong-id";
    await assert.rejects(
      call("mapping", {
        ...scope,
        kind: "account",
        key: "sales",
        remoteId: "801",
        confirm: true,
      }),
    );
    providerMode = "ok";
    const saved = (await call("mapping", {
      ...scope,
      kind: "account",
      key: "sales",
      remoteId: "801",
      confirm: true,
    })) as ZohoReviewSession;
    assert.notEqual(saved.revision, selected.revision);
    assert.equal(
      (
        await db.query(
          "select remote_id from accounting_field_mappings where connection_id=$1",
          [connection],
        )
      ).rows[0].remote_id,
      "801",
    );
    await assert.rejects(
      call("mapping", {
        ...scope,
        kind: "account",
        key: "sales",
        remoteId: "801",
        confirm: true,
      }),
    );
    const scoped = { grant, revision: saved.revision },
      job = randomUUID(),
      foreignJob = randomUUID();
    for (const [id, branch] of [
      [job, entity],
      [foreignJob, other],
    ])
      await db.query(
        "insert into bridge_cloud_outbox(id,business_id,connection_id,company_entity_id,organization_id,kind,record_id,snapshot,status) values($1,$2,$3,$4,'100','sale',$5,'{}','uncertain')",
        [id, business, connection, branch, randomUUID()],
      );
    await assert.rejects(
      call("retry", { ...scoped, jobId: foreignJob, confirm: true }),
    );
    await call("retry", { ...scoped, jobId: job, confirm: true });
    assert.equal(
      (
        await db.query("select status from bridge_cloud_outbox where id=$1", [
          job,
        ])
      ).rows[0].status,
      "pending",
    );
    assert.equal(
      (
        await db.query("select status from bridge_cloud_outbox where id=$1", [
          foreignJob,
        ])
      ).rows[0].status,
      "uncertain",
    );
    providerMode = "revoke";
    await assert.rejects(
      call("page", { ...scoped, resource: "accounts", page: 1 }),
    );
    assert.equal(await call("session"), null);
    await db.query("update bridge_devices set revoked_at=null where id=$1", [
      device,
    ]);
    await db.query(
      "update accounting_connections set connected_at=clock_timestamp() where id=$1",
      [connection],
    );
    assert.equal(await call("session"), null);
    assert.equal(
      (
        await db.query(
          "select has_function_privilege('authenticated','bridge_zoho_device_review(uuid,uuid,uuid,uuid,text,jsonb)','EXECUTE') allowed",
        )
      ).rows[0].allowed,
      false,
    );
    assert.equal(
      (
        await db.query(
          "select has_table_privilege('anon','bridge_zoho_device_grants','SELECT') allowed",
        )
      ).rows[0].allowed,
      false,
    );
    assert.ok(providerCalls >= 4);
    assert.ok(hit.includes("bridge_zoho_device_review"));
    console.log(
      "PASS production Zoho device handler with real PostgreSQL, scoped grants, paginated read-only provider, explicit confirmation, stale-review rejection, original-job retry and reauthorization fences.",
    );
  } finally {
    global.fetch = restore;
    await cluster.stop();
  }
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
