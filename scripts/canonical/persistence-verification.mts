/**
 * Disposable PostgreSQL checks for canon.project_delivery.
 * Uses psql so the worktree does not need a Node database driver.
 * No merchant data and no operational migration chain.
 */
import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { promisify } from "node:util";

const exec = promisify(execFile);
const dir = mkdtempSync("/tmp/canon-persistence-pg-");
const port = "54343";
const business = "11111111-1111-4111-8111-111111111111";
const other = "22222222-2222-4222-8222-222222222222";
const consentA = "33333333-3333-4333-8333-333333333333";
const consentB = "44444444-4444-4444-8444-444444444444";
const versionA = "55555555-5555-4555-8555-555555555555";
const versionB = "66666666-6666-4666-8666-666666666666";
const versionC = "99999999-9999-4999-8999-999999999999";
const recordA = "77777777-7777-4777-8777-777777777777";
const recordB = "88888888-8888-4888-8888-888888888888";

execFileSync("initdb", ["-D", `${dir}/data`, "-U", "postgres", "-A", "trust", "--no-sync"], { stdio: "ignore" });
execFileSync("pg_ctl", ["-D", `${dir}/data`, "-o", `-p ${port} -c listen_addresses=127.0.0.1 -c unix_socket_directories=/tmp`, "-l", `${dir}/log`, "-w", "start"], { stdio: "ignore" });
execFileSync("psql", ["-h", "/tmp", "-p", port, "-U", "postgres", "-d", "postgres", "-c", "create database canon_persistence"], { stdio: "ignore" });

const psql = (sql: string, user = "postgres") => {
  try {
    return execFileSync("psql", ["-h", "/tmp", "-p", port, "-U", user, "-d", "canon_persistence", "-q", "-v", "ON_ERROR_STOP=1", "-tA", "-c", sql], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  } catch (error) {
    const failed = error as { stderr?: Buffer | string };
    throw new Error(String(failed.stderr ?? error));
  }
};
const psqlFile = (path: string) => execFileSync("psql", ["-h", "/tmp", "-p", port, "-U", "postgres", "-d", "canon_persistence", "-v", "ON_ERROR_STOP=1", "-f", path], { stdio: "ignore" });
const q = (value: string) => `'${value.replaceAll("'", "''")}'`;
const deliver = (body: Record<string, unknown>) => JSON.parse(psql(`select canon.project_delivery(${q(JSON.stringify(body))}::jsonb)`));

psqlFile("lib/canonical/draft-schema/001_canon_draft.sql");
psqlFile("lib/canonical/persistence/002_transactions.sql");
psql(`create role report_other login;
  grant canon_report_reader to report_other;
  insert into canon.business_access values ('postgres', ${q(business)}, 'merchant'), ('postgres', ${q(other)}, 'merchant'),
    ('report_other', ${q(other)}, 'merchant');`);

const order = (extra: Record<string, unknown>, records?: unknown[]) => deliver({
  businessId: business,
  deliveryId: "delivery-order-1-0001",
  event: "observation",
  provider: "shopify",
  providerAccountId: "shop_a",
  consentId: consentA,
  consentState: "granted",
  sourceVersionId: versionA,
  sourceRecordId: recordA,
  versionNo: 1,
  payloadHash: "hash-a",
  sourceUpdatedAt: "2026-11-03T00:00:00Z",
  observedAt: "2026-11-04T00:00:00Z",
  sourceState: "present",
  normalizerId: "shopify.order",
  normalizerVersion: "1",
  synthetic: false,
  records: records ?? [
    { kind: "commerce_order", objectType: "order", scope: "account", externalId: "gid://shopify/Order/1", datasetKey: "orders" },
    { kind: "commerce_line", objectType: "line", scope: "account", externalId: "gid://shopify/Line/1" },
  ],
  ...extra,
});

let passed = 0;
const check = async (name: string, fn: () => void | Promise<void>) => { await fn(); passed += 1; console.log(`PASS ${name}`); };

try {
  await check("one delivery stores every record and one receipt", () => {
    const result = order({});
    assert.equal(result.status, "applied");
    assert.match(result.receipt, /^canon1:/);
    assert.equal(psql(`select count(*) from canon.projection_versions where business_id = ${q(business)}`), "2");
    assert.equal(psql(`select count(*) from canon.projection_current where source_version_id = ${q(versionA)}`), "2");
    assert.equal(psql("select count(*) from information_schema.columns where table_schema = 'canon' and column_name = 'raw_payload'"), "0");
  });

  await check("a second order does not replace the first", () => {
    const result = order({
      deliveryId: "delivery-order-2-0001", sourceVersionId: versionB, sourceRecordId: recordB, payloadHash: "hash-b",
    }, [{ kind: "commerce_order", objectType: "order", scope: "account", externalId: "gid://shopify/Order/2" }]);
    assert.equal(result.status, "applied");
    const currents = psql(`
      select i.external_id || ' ' || c.source_version_id
      from canon.projection_current c
      join canon.external_identities i on i.id = c.identity_id
      where c.business_id = ${q(business)} and i.object_type = 'order'
      order by i.external_id`);
    assert.equal(currents, `gid://shopify/Order/1 ${versionA}\ngid://shopify/Order/2 ${versionB}`);
  });

  await check("a second provider account is a different identity", () => {
    const result = deliver({
      businessId: business, deliveryId: "delivery-shop-c-order-1", event: "observation", provider: "shopify", providerAccountId: "shop_c",
      consentId: "01010101-0101-4101-8101-010101010101", consentState: "granted", sourceVersionId: "abab0000-0000-4000-8000-0000000000c1", sourceRecordId: recordA,
      payloadHash: "hash-shop-c", sourceUpdatedAt: "2026-11-03T00:00:00Z", observedAt: "2026-11-04T00:00:00Z",
      normalizerId: "shopify.order", normalizerVersion: "1",
      records: [{ kind: "commerce_order", objectType: "order", scope: "account", externalId: "gid://shopify/Order/1" }],
    });
    assert.equal(result.status, "applied");
    assert.equal(psql(`select count(distinct provider_account_id) from canon.external_identities where business_id = ${q(business)} and external_id = 'gid://shopify/Order/1' and object_type = 'order'`), "2");
  });

  await check("equal source times across records stay ambiguous and issues are stored", () => {
    const first = deliver({
      businessId: business, deliveryId: "delivery-tie-left-0001", event: "observation", provider: "shopify", providerAccountId: "shop_a",
      consentId: consentA, consentState: "granted", sourceVersionId: "abab0000-0000-4000-8000-0000000000a1", sourceRecordId: recordA,
      payloadHash: "hash-tie-a", sourceUpdatedAt: "2026-11-03T00:00:00Z", observedAt: "2026-11-04T00:00:00Z",
      normalizerId: "shopify.order", normalizerVersion: "1",
      issues: [{ code: "no_canonical_kind:location", detail: "location has no canonical kind" }],
      records: [{ kind: "commerce_order", objectType: "order", scope: "account", externalId: "gid://shopify/Order/tie" }],
    });
    const second = deliver({
      businessId: business, deliveryId: "delivery-tie-right-001", event: "observation", provider: "shopify", providerAccountId: "shop_a",
      consentId: consentA, consentState: "granted", sourceVersionId: "abab0000-0000-4000-8000-0000000000a2", sourceRecordId: recordB,
      payloadHash: "hash-tie-b", sourceUpdatedAt: "2026-11-03T00:00:00Z", observedAt: "2026-11-04T01:00:00Z",
      normalizerId: "shopify.order", normalizerVersion: "1",
      records: [{ kind: "commerce_order", objectType: "order", scope: "account", externalId: "gid://shopify/Order/tie" }],
    });
    assert.equal(first.status, "applied");
    assert.equal(second.status, "applied");
    assert.equal(psql(`select selection || ' ' || coalesce(source_version_id::text, 'null') from canon.projection_current c join canon.external_identities i on i.id = c.identity_id where i.external_id = 'gid://shopify/Order/tie'`), "ambiguous null");
    assert.equal(psql("select count(*) from canon.normalization_issues where code = 'no_canonical_kind:location'"), "1");
  });

  await check("synthetic evidence and a qualified native id are refused before any version is stored", () => {
    const synthetic = deliver({
      businessId: business, deliveryId: "delivery-synthetic-0001", event: "observation", provider: "shopify", providerAccountId: "shop_a",
      consentId: consentA, consentState: "granted", sourceVersionId: versionC, sourceRecordId: recordA, payloadHash: "hash-syn",
      observedAt: "2026-11-04T00:00:00Z", normalizerId: "shopify.order", normalizerVersion: "1", synthetic: true,
      records: [{ kind: "commerce_order", objectType: "order", scope: "account", externalId: "gid://shopify/Order/synthetic" }],
    });
    assert.equal(synthetic.reason, "synthetic_not_merchant_evidence");
    assert.equal(synthetic.receipt, null);
    const qualified = deliver({
      businessId: business, deliveryId: "delivery-qualified-id-1", event: "observation", provider: "tally", providerAccountId: "company_a",
      consentId: "02020202-0202-4202-8202-020202020202", consentState: "granted", sourceVersionId: "abab0000-0000-4000-8000-0000000000d1", sourceRecordId: recordA,
      payloadHash: "hash-tally", observedAt: "2026-11-04T00:00:00Z", normalizerId: "tally.voucher", normalizerVersion: "1",
      records: [{ kind: "accounting_voucher", objectType: "bill", scope: "parent", externalId: "ledger_1:bill_9", parentKey: "ledger_1" }],
    });
    assert.equal(qualified.reason, "qualified_native_id");
    assert.equal(psql("select count(*) from canon.projection_versions where payload_hash in ('hash-syn', 'hash-tally')"), "0");
  });

  await check("the same delivery replays one receipt and a conflicting receipt fails", () => {
    const again = order({});
    assert.equal(again.status, "replay");
    const conflict = order({ receipt: "canon1:different-receipt-value" });
    assert.equal(conflict.status, "conflict");
    assert.equal(conflict.receipt, again.receipt);
  });

  await check("an unchanged source version refreshes freshness without a new version", () => {
    const before = psql("select count(*) from canon.projection_versions");
    const fresh = order({ deliveryId: "delivery-order-1-fresh", observedAt: "2026-11-05T00:00:00Z" });
    assert.equal(fresh.status, "freshness");
    assert.equal(psql("select count(*) from canon.projection_versions"), before);
  });

  await check("a conflicting payload does not apply", () => {
    const conflict = order({ deliveryId: "delivery-order-1-conflict", payloadHash: "hash-other" });
    assert.equal(conflict.status, "conflict");
    assert.equal(conflict.reason, "source_version_conflict");
    assert.equal(conflict.receipt, null);
  });

  await check("rollback leaves no receipt", () => {
    psql(`begin; select canon.project_delivery(${q(JSON.stringify({
      businessId: business, deliveryId: "delivery-rolled-back-01", event: "observation", provider: "shopify", providerAccountId: "shop_a",
      consentId: consentA, consentState: "granted", sourceVersionId: versionC, sourceRecordId: recordB, versionNo: 1, payloadHash: "hash-c",
      observedAt: "2026-11-06T00:00:00Z", sourceUpdatedAt: "2026-11-06T00:00:00Z", normalizerId: "shopify.order", normalizerVersion: "1",
      records: [{ kind: "commerce_order", objectType: "order", scope: "account", externalId: "gid://shopify/Order/3" }],
    }))}::jsonb); rollback;`);
    assert.equal(psql("select count(*) from canon.transport_inbox where delivery_id = 'delivery-rolled-back-01'"), "0");
  });

  await check("an earlier source time does not become current", () => {
    deliver({
      businessId: business, deliveryId: "delivery-order-1-older", event: "observation", provider: "shopify", providerAccountId: "shop_a",
      consentId: consentA, consentState: "granted", sourceVersionId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", sourceRecordId: recordA,
      versionNo: 2, payloadHash: "hash-old", sourceUpdatedAt: "2026-11-01T00:00:00Z", observedAt: "2026-11-07T00:00:00Z",
      normalizerId: "shopify.order", normalizerVersion: "1",
      records: [{ kind: "commerce_order", objectType: "order", scope: "account", externalId: "gid://shopify/Order/1" }],
    });
    assert.equal(psql(`
      select c.source_version_id || ' ' || v.out_of_order
      from canon.projection_current c
      join canon.external_identities i on i.id = c.identity_id and i.external_id = 'gid://shopify/Order/1' and i.object_type = 'order'
      join canon.projection_versions v on v.identity_id = c.identity_id and v.payload_hash = 'hash-old'`), `${versionA} true`);
  });

  await check("cancellation then deletion keeps both states", () => {
    const cancelled = deliver({
      businessId: business, deliveryId: "delivery-order-2-cancel", event: "deletion", provider: "shopify", providerAccountId: "shop_a",
      consentId: consentA, consentState: "granted", sourceVersionId: versionB, sourceRecordId: recordB, payloadHash: "hash-b",
      observedAt: "2026-11-08T00:00:00Z", sourceState: "cancelled", normalizerId: "shopify.order", normalizerVersion: "1",
      records: [{ kind: "commerce_order", objectType: "order", scope: "account", externalId: "gid://shopify/Order/2" }],
    });
    const deleted = deliver({
      businessId: business, deliveryId: "delivery-order-2-delete", event: "deletion", provider: "shopify", providerAccountId: "shop_a",
      consentId: consentA, consentState: "granted", sourceVersionId: versionB, sourceRecordId: recordB, payloadHash: "hash-b",
      observedAt: "2026-11-09T00:00:00Z", sourceState: "deleted", normalizerId: "shopify.order", normalizerVersion: "1",
      records: [{ kind: "commerce_order", objectType: "order", scope: "account", externalId: "gid://shopify/Order/2" }],
    });
    assert.equal(cancelled.reason, "source_cancelled");
    assert.equal(deleted.reason, "source_deleted");
    assert.equal(psql(`select source_state from canon.source_lifecycle where source_key = ${q(recordB)}`), "deleted");
    const stale = deliver({
      businessId: business, deliveryId: "delivery-order-2-cancel-late", event: "deletion", provider: "shopify", providerAccountId: "shop_a",
      consentId: consentA, consentState: "granted", sourceRecordId: recordB, observedAt: "2026-11-08T00:00:00Z", sourceState: "cancelled",
    });
    assert.equal(stale.reason, "stale_lifecycle_ignored");
  });

  await check("revocation blocks the old consent and a new consent can collect a new version", () => {
    const revoked = deliver({
      businessId: business, deliveryId: "revocation-consent-a-1", event: "revocation", provider: "shopify", providerAccountId: "shop_a", consentId: consentA,
    });
    assert.equal(revoked.reason, "account_quarantine");
    const queued = order({ deliveryId: "delivery-after-revoke", sourceVersionId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", sourceRecordId: recordA, payloadHash: "hash-queued" },
      [{ kind: "commerce_order", objectType: "order", scope: "account", externalId: "gid://shopify/Order/1" }]);
    assert.equal(queued.reason, "consent_blocked");
    const reauthorized = deliver({
      businessId: business, deliveryId: "delivery-reauthorized-01", event: "observation", provider: "shopify", providerAccountId: "shop_a",
      consentId: consentB, consentState: "granted", sourceVersionId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc", sourceRecordId: recordA,
      versionNo: 3, payloadHash: "hash-new", sourceUpdatedAt: "2026-11-10T00:00:00Z", observedAt: "2026-11-10T00:00:00Z",
      normalizerId: "shopify.order", normalizerVersion: "1",
      records: [{ kind: "commerce_order", objectType: "order", scope: "account", externalId: "gid://shopify/Order/1" }],
    });
    assert.equal(reauthorized.status, "applied");
    const stale = deliver({
      businessId: business, deliveryId: "delivery-old-version-new-consent", event: "observation", provider: "shopify", providerAccountId: "shop_a",
      consentId: consentB, consentState: "granted", sourceVersionId: versionA, sourceRecordId: recordA, payloadHash: "hash-a",
      observedAt: "2026-11-11T00:00:00Z", normalizerId: "shopify.order", normalizerVersion: "1",
      records: [{ kind: "commerce_order", objectType: "order", scope: "account", externalId: "gid://shopify/Order/1" }],
    });
    assert.equal(stale.reason, "freshness_only");
  });

  await check("a consent purge does not block a later collection and does not restore the purged version", () => {
    const purge = deliver({
      businessId: business, deliveryId: "privacy-purge-consent-b", event: "privacy_purge", provider: "shopify", providerAccountId: "shop_a", consentId: consentB,
    });
    assert.equal(purge.reason, "consent_purged");
    const resurrect = deliver({
      businessId: business, deliveryId: "delivery-resurrect-purged", event: "observation", provider: "shopify", providerAccountId: "shop_a",
      consentId: "dddddddd-dddd-4ddd-8ddd-dddddddddddd", consentState: "granted", sourceVersionId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
      sourceRecordId: recordA, payloadHash: "hash-new", observedAt: "2026-11-12T00:00:00Z", sourceUpdatedAt: "2026-11-12T00:00:00Z",
      normalizerId: "shopify.order", normalizerVersion: "1",
      records: [{ kind: "commerce_order", objectType: "order", scope: "account", externalId: "gid://shopify/Order/1" }],
    });
    assert.equal(resurrect.reason, "purged_version");
    const later = deliver({
      businessId: business, deliveryId: "delivery-after-purge-new", event: "observation", provider: "shopify", providerAccountId: "shop_a",
      consentId: "dddddddd-dddd-4ddd-8ddd-dddddddddddd", consentState: "granted", sourceVersionId: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
      sourceRecordId: recordA, versionNo: 4, payloadHash: "hash-after", sourceUpdatedAt: "2026-11-13T00:00:00Z", observedAt: "2026-11-13T00:00:00Z",
      normalizerId: "shopify.order", normalizerVersion: "1",
      records: [{ kind: "commerce_order", objectType: "order", scope: "account", externalId: "gid://shopify/Order/1" }],
    });
    assert.equal(later.status, "applied");
    psql(`delete from canon.projection_versions where source_version_id = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'`);
    assert.throws(() => psql(`insert into canon.projection_versions(
      business_id, identity_id, provider, provider_account_id, record_id, source_version_id, payload_hash,
      observed_at, source_state, normalizer_id, normalizer_version, out_of_order, delivery_id)
      select ${q(business)}, id, 'shopify', 'shop_a', ${q(recordA)}, 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', 'hash-new', now(), 'present', 'shopify.order', '1', false, 'restore'
      from canon.external_identities where external_id = 'gid://shopify/Order/1' and object_type = 'order'`), /purged_version/);
  });

  await check("a tenant purge blocks that business only", () => {
    deliver({ businessId: business, deliveryId: "tenant-purge-business-a", event: "tenant_purge" });
    const blocked = deliver({
      businessId: business, deliveryId: "delivery-after-tenant", event: "observation", provider: "shopify", providerAccountId: "shop_b",
      consentId: "ffffffff-ffff-4fff-8fff-ffffffffffff", consentState: "granted", sourceVersionId: "12121212-1212-4121-8121-121212121212",
      sourceRecordId: recordB, payloadHash: "hash-z", observedAt: "2026-11-14T00:00:00Z", normalizerId: "shopify.order", normalizerVersion: "1",
      records: [{ kind: "commerce_order", objectType: "order", scope: "account", externalId: "gid://shopify/Order/9" }],
    });
    assert.equal(blocked.reason, "tenant_purged");
    const neighbour = deliver({
      businessId: other, deliveryId: "delivery-other-business", event: "observation", provider: "shopify", providerAccountId: "shop_b",
      consentId: consentA, consentState: "granted", sourceVersionId: versionA, sourceRecordId: recordA, payloadHash: "hash-a",
      observedAt: "2026-11-04T00:00:00Z", sourceUpdatedAt: "2026-11-03T00:00:00Z", normalizerId: "shopify.order", normalizerVersion: "1",
      records: [{ kind: "commerce_order", objectType: "order", scope: "account", externalId: "gid://shopify/Order/1" }],
    });
    assert.equal(neighbour.status, "applied");
  });

  await check("report access follows the authenticated business, not a caller uuid", () => {
    const visible = psql(`begin;
      select set_config('request.jwt.claim.business_id', ${q(other)}, true);
      select canon.open_report(${q(other)});
      select count(*) from canon.merchant_current;
      select count(*) from canon.merchant_current where business_id = ${q(business)};`, "report_other");
    const counts = visible.split("\n").filter((line) => /^\d+$/.test(line));
    assert.ok(Number(counts[0]) > 0);
    assert.equal(counts[1], "0");
    assert.throws(() => psql(`begin; select set_config('request.jwt.claim.business_id', ${q(other)}, true); select canon.open_report(${q(business)}); commit;`, "report_other"), /business_not_authorized/);
    assert.throws(() => psql("set role canon_report_reader; select * from canon.projection_current;"), /permission denied/);
  });

  await check("the projection role cannot write an operational ledger", () => {
    psql("create table public.sales_visits(id int)");
    assert.throws(() => psql("set role canon_projection; insert into public.sales_visits(id) values (1);"), /permission denied/);
    const body = psql("select pg_get_functiondef('canon.project_delivery(jsonb)'::regprocedure)");
    assert.equal(body.includes("sales_visits"), false);
    assert.equal(body.includes("inventory_units"), false);
  });

  await check("two workers can commit different orders and one allocation cannot pass the cap", () => {
    const call = (deliveryId: string, sourceVersionId: string, recordId: string, hash: string, external: string) => exec("psql", ["-h", "/tmp", "-p", port, "-U", "postgres", "-d", "canon_persistence", "-v", "ON_ERROR_STOP=1", "-tA", "-c",
      `select canon.project_delivery(${q(JSON.stringify({
        businessId: other, deliveryId, event: "observation", provider: "shopify", providerAccountId: "shop_b",
        consentId: consentA, consentState: "granted", sourceVersionId, sourceRecordId: recordId, payloadHash: hash,
        observedAt: "2026-11-15T00:00:00Z", sourceUpdatedAt: "2026-11-15T00:00:00Z",
        normalizerId: "shopify.order", normalizerVersion: "1",
        records: [{ kind: "commerce_order", objectType: "order", scope: "account", externalId: external }],
      }))}::jsonb)`]);
    return Promise.all([
      call("concurrent-order-left", "abababab-abab-4aba-8aba-abababababab", recordA, "left", "gid://shopify/Order/left"),
      call("concurrent-order-right", "cdcdcdcd-cdcd-4cdc-8cdc-cdcdcdcdcdcd", recordB, "right", "gid://shopify/Order/right"),
    ]).then((both) => {
      assert.equal(JSON.parse(both[0].stdout).status, "applied");
      assert.equal(JSON.parse(both[1].stdout).status, "applied");
      const source = "12121212-3434-4121-8121-565656565656";
      psql(`insert into canon.allocation_caps(business_id, source_id, dimension, cap_minor) values (${q(other)}, ${q(source)}, 'money', 100)`);
      psql(`insert into canon.match_rules(id, version, keys, semantics_established) values ('pay', '1', '{payment_id}', true)`);
      for (const id of ["13131313-1313-4131-8131-131313131313", "14141414-1414-4141-8141-141414141414", "15151515-1515-4151-8151-151515151515"]) {
        psql(`insert into canon.observed_entities(id, business_id, kind, normalizer_id, normalizer_version, source_version_id) values (${q(id)}, ${q(other)}, 'payment', 'n', '1', ${q(id)})`);
      }
      psql(`insert into canon.entity_links(id, business_id, left_id, right_id, relation, status, method, rule_id, rule_version, semantics_established, evidence_ref)
        values ('16161616-1616-4161-8161-161616161616', ${q(other)}, '13131313-1313-4131-8131-131313131313', '14141414-1414-4141-8141-141414141414', 'pays_for', 'candidate', 'human_review', 'pay', '1', false, 'a'),
               ('17171717-1717-4171-8171-171717171717', ${q(other)}, '13131313-1313-4131-8131-131313131313', '15151515-1515-4151-8151-151515151515', 'pays_for', 'candidate', 'human_review', 'pay', '1', false, 'b')`);
      psql(`insert into canon.link_allocations(business_id, link_id, source_id, dimension, amount_minor, status)
        values (${q(other)}, '16161616-1616-4161-8161-161616161616', ${q(source)}, 'money', 60, 'active')`);
      assert.throws(() => psql(`insert into canon.link_allocations(business_id, link_id, source_id, dimension, amount_minor, status)
        values (${q(other)}, '17171717-1717-4171-8171-171717171717', ${q(source)}, 'money', 50, 'active')`), /allocation_exceeds_source/);
    });
  });

  await check("retention expiry blocks that consent and a restored row is purged again", () => {
    const expired = deliver({
      businessId: other, deliveryId: "retention-expiry-consent-b", event: "retention_expiry", provider: "shopify", providerAccountId: "shop_b", consentId: consentB,
    });
    assert.equal(expired.reason, "consent_expired");
    const blocked = deliver({
      businessId: other, deliveryId: "delivery-after-expiry-01", event: "observation", provider: "shopify", providerAccountId: "shop_b",
      consentId: consentB, consentState: "granted", sourceVersionId: "abab0000-0000-4000-8000-0000000000e1", sourceRecordId: recordA,
      payloadHash: "hash-expired", observedAt: "2026-11-16T00:00:00Z", sourceUpdatedAt: "2026-11-16T00:00:00Z",
      normalizerId: "shopify.order", normalizerVersion: "1",
      records: [{ kind: "commerce_order", objectType: "order", scope: "account", externalId: "gid://shopify/Order/expired" }],
    });
    assert.equal(blocked.reason, "consent_blocked");
    assert.equal(psql("select canon.reapply_tombstones()"), "0");
    assert.equal(psql(`select count(*) from canon.projection_versions where business_id = ${q(business)}`), "0");
  });

  await check("the projection role can commit a delivery and cannot call the retired writer", () => {
    const result = JSON.parse(psql(`set role canon_projection; select canon.project_delivery(${q(JSON.stringify({
      businessId: other, deliveryId: "delivery-as-projection", event: "observation", provider: "shopify", providerAccountId: "shop_b",
      consentId: consentA, consentState: "granted", sourceVersionId: "abab0000-0000-4000-8000-0000000000f1", sourceRecordId: recordA,
      payloadHash: "hash-role", observedAt: "2026-11-17T00:00:00Z", sourceUpdatedAt: "2026-11-17T00:00:00Z",
      normalizerId: "shopify.order", normalizerVersion: "1",
      records: [{ kind: "commerce_order", objectType: "order", scope: "account", externalId: "gid://shopify/Order/role" }],
    }))}::jsonb)`));
    assert.equal(result.status, "applied");
    assert.throws(() => psql(`set role canon_projection; select canon.commit_delivery(${q(business)}, 'delivery-xxxxxxxx', 'receipt', ${q(versionA)}, 'shopify', 'shop_a', ${q(recordA)}, 1, ${q(versionB)}, 'hash', now(), now(), 'present', 'shopify.order', '1');`), /permission denied/);
  });

  await check("a probabilistic link cannot be verified", () => {
    psql(`insert into canon.entity_links(id, business_id, left_id, right_id, relation, status, method, rule_id, rule_version, semantics_established, confidence, evidence_ref)
      values ('18181818-1818-4181-8181-181818181818', ${q(other)}, '13131313-1313-4131-8131-131313131313', '14141414-1414-4141-8141-141414141414', 'pays_for', 'candidate', 'probabilistic', 'pay', '1', false, 0.4, 'guess')`);
    assert.throws(() => psql(`begin;
      select set_config('request.jwt.claim.business_id', ${q(other)}, true);
      set role canon_reviewer;
      select canon.open_report(${q(other)});
      select canon.decide_link(${q(other)}, '18181818-1818-4181-8181-181818181818', 'verified');`), /probabilistic_not_verified/);
  });

  console.log(`\n${passed} persistent checks passed.`);
} finally {
  execFileSync("pg_ctl", ["-D", `${dir}/data`, "-m", "immediate", "stop"], { stdio: "ignore" });
  rmSync(dir, { recursive: true, force: true });
}
