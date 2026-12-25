import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { AccountingError } from "../lib/integrations/accounting/errors";
import { ZohoBooksClient } from "../lib/integrations/accounting/providers/zoho-books/client";
import {
  booksApiBase,
  trustedZohoHost,
  assertZohoRegionPair,
} from "../lib/integrations/accounting/providers/zoho-books/config";
import type { ZohoApi } from "../lib/integrations/accounting/providers/zoho-books/session";
import {
  documentPlan,
  settlementPlan,
  refundPlan,
  type ZohoMappings,
} from "../lib/bridge/zoho/plans";
import {
  executeCloudPlan,
  verifyRemote,
  zohoRecord,
} from "../lib/bridge/zoho/transport";
import {
  CloudReview,
  CloudWait,
  type CloudPlan,
  type CloudOperation,
  type CloudOperationStore,
  type CloudJob,
} from "../lib/bridge/zoho/types";
import { cloudPlans } from "../lib/bridge/zoho/source";
import { PREVIEW_LIMIT, previewPosting, readOnlyApi } from "../lib/bridge/zoho/preview";
import { receiptProof } from "../lib/bridge/zoho/receipts";
import { assertOAuthContext } from "../lib/integrations/accounting/providers/zoho-books/oauth-state";
import { cloudOwner } from "../lib/bridge/zoho/service";
import { cloudJobFailure } from "../lib/bridge/zoho/worker";
import { assertRecovery } from "./recovery-conformance";
// These suites exercise posting itself. The lock has its own suite: zoho-write-lock-tests.ts.
process.env.ZOHO_BOOKS_WRITES = "on";
const id = (n: number) =>
  `99000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const mappings: ZohoMappings = [
  { mapping_kind: "account", local_key: "sales", remote_id: "201" },
  { mapping_kind: "account", local_key: "purchases", remote_id: "202" },
  { mapping_kind: "account", local_key: "payment:Cash", remote_id: "203" },
  { mapping_kind: "tax", local_key: "gst_5_intra", remote_id: "55" },
  { mapping_kind: "tax", local_key: "gst_5_inter", remote_id: "56" },
];
const voucher = {
  localId: id(1),
  number: "EXISTING-CODE",
  date: "2026-10-01",
  party: { name: "101" },
  lines: [
    {
      itemName: "301",
      quantity: 1,
      unit: "pcs",
      rate: 200,
      taxable: 200,
      gstPercent: 5,
    },
  ],
  cgst: 5,
  sgst: 5,
  igst: 0,
  roundOff: 0,
  total: 210,
};
class MemoryOperations implements CloudOperationStore {
  rows = new Map<string, CloudOperation>();
  async read(key: string) {
    return this.rows.get(key) || null;
  }
  async begin(key: string, hash: string) {
    if (this.rows.has(key)) return false;
    this.rows.set(key, {
      request_hash: hash,
      status: "submitting",
      remote_id: null,
    });
    return true;
  }
  async complete(key: string, remote_id: string) {
    const r = this.rows.get(key);
    assert(r, "Every completion has a durable fence");
    this.rows.set(key, { ...r, status: "completed", remote_id });
  }
}
function remoteFor(
  plan: CloudPlan,
  remoteId = "801",
  status = "open",
): Record<string, any> {
  const x = plan.expected;
  return {
    ...plan.body,
    [plan.idKey]: remoteId,
    reference_number: x.reference,
    date: x.date,
    total: x.total,
    amount: x.total,
    status,
    is_inclusive_tax: false,
    ...(x.lines
      ? {
          line_items: structuredClone(x.lines).map((l, i) => ({
            ...l,
            line_item_id: String(7000 + i),
          })),
        }
      : {}),
    ...(x.parentKey ? { [x.parentKey]: x.parentId } : {}),
    ...(x.accountId ? { account_id: x.accountId } : {}),
    ...(x.allocations
      ? {
          [x.allocationKey!]: x.allocations.map((a) => ({
            [x.allocationKey === "invoices" ? "invoice_id" : "bill_id"]: a.id,
            amount_applied: a.amount,
          })),
        }
      : {}),
  };
}
function simulatedApi(plan: CloudPlan) {
  const records = new Map<string, Record<string, any>>();
  let creates = 0,
    activations = 0;
  let lostCreate = false,
    lostActivation = false;
  let lookupError = false;
  const api: ZohoApi = {
    list: async () => {
      if (lookupError) throw Error("read failed");
      return [...records.values()];
    },
    get: async (path) => {
      const row = records.get(path.split("/").at(-1)!);
      return { [plan.objectKey]: row };
    },
    post: async (path) => {
      if (path.includes("/status/")) {
        activations++;
        records.get(path.split("/").at(-3)!)!.status = plan.openStatus;
        if (lostActivation)
          throw new AccountingError("lost status response", {
            code: "write_uncertain",
          });
        return { code: 0 };
      }
      creates++;
      const row = remoteFor(
        plan,
        String(800 + creates),
        plan.openStatus ? "draft" : "open",
      );
      records.set(String(row[plan.idKey]), row);
      if (lostCreate)
        throw new AccountingError("lost create response", {
          code: "write_uncertain",
        });
      return { [plan.objectKey]: row };
    },
  };
  return {
    api,
    records,
    get creates() {
      return creates;
    },
    get activations() {
      return activations;
    },
    loseCreate() {
      lostCreate = true;
    },
    loseActivation() {
      lostActivation = true;
    },
    breakLookup() {
      lookupError = true;
    },
  };
}
async function transportCases() {
  assert.equal(
    cloudJobFailure(new CloudWait("Original invoice is not linked")).status,
    "blocked",
    "Unresolved original documents leave the pending queue so another shop can progress",
  );
  assert.equal(
    cloudJobFailure(new CloudReview("Unknown write", true)).status,
    "uncertain",
  );
  assert.match(
    cloudJobFailure(new CloudWait("Original invoice is not linked")).message,
    /recheck this saved job/,
  );

  const vendor = settlementPlan(
    "supplier_payment",
    {
      id: id(999),
      party: "102",
      document: "900",
      date: "2026-10-01",
      mode: "Cash",
      amount: 50,
    },
    mappings,
  );
  const flat = remoteFor(vendor, "812");
  assert.equal(zohoRecord(flat, vendor).payment_id, "812");
  assert.equal(
    zohoRecord({ vendorpayment: [flat] }, vendor, "812").payment_id,
    "812",
  );
  assert.equal(vendor.body.paid_through_account_id, "203");

  const plan = documentPlan("sale", voucher, mappings, id(1));
  assert.equal(plan.body.is_inclusive_tax, false);
  assert.equal(plan.expected.reference, `SATVASEEKR-SALE-${id(1)}`);
  for (const kind of [
    "sale",
    "purchase",
    "sales_return",
    "purchase_return",
  ] as const) {
    const p = documentPlan(kind, voucher, mappings, id(1));
    const mock = simulatedApi(p),
      store = new MemoryOperations();
    const remote = await executeCloudPlan(mock.api, store, p);
    assert(remote);
    await executeCloudPlan(mock.api, store, p);
    assert.equal(mock.creates, 1);
    assert.equal(mock.activations, 1);
  }
  for (const p of [
    settlementPlan(
      "receipt",
      {
        id: id(3),
        party: "101",
        document: "900",
        date: "2026-10-01",
        mode: "Cash",
        amount: 50,
      },
      mappings,
    ),
    settlementPlan(
      "supplier_payment",
      {
        id: id(4),
        party: "102",
        document: "901",
        date: "2026-10-01",
        mode: "Cash",
        amount: 50,
      },
      mappings,
    ),
    refundPlan(
      {
        id: id(5),
        creditId: "999",
        returnId: id(6),
        date: "2026-10-01",
        mode: "Cash",
        amount: 105,
      },
      mappings,
    ),
  ]) {
    const mock = simulatedApi(p),
      store = new MemoryOperations();
    await executeCloudPlan(mock.api, store, p);
    await executeCloudPlan(mock.api, store, p);
    assert.equal(mock.creates, 1);
    assert.equal(mock.activations, 0);
  }
  // Reviewed historical invoices use their existing identity/reference, never another create.
  {
    const linked = structuredClone(plan);
    linked.knownRemoteId = "880";
    linked.expected.reference = "SHOP-EXISTING-INVOICE";
    linked.body.reference_number = linked.expected.reference;
    const m = simulatedApi(linked),
      s = new MemoryOperations();
    m.records.set("880", remoteFor(linked, "880", "paid"));
    m.breakLookup(); // Identity is known; no list search is necessary.
    assert.equal(await executeCloudPlan(m.api, s, linked), "880");
    await executeCloudPlan(m.api, s, linked);
    assert.equal(m.creates, 0);
    assert.equal(m.activations, 0);
    assert.throws(
      () => zohoRecord(remoteFor(linked, "881"), linked, "880"),
      CloudReview,
    );
  }
  {
    const m = simulatedApi(plan),
      s = new MemoryOperations();
    await executeCloudPlan(m.api, s, plan);
    const changedLink = { ...plan, knownRemoteId: "999" };
    await assert.rejects(
      executeCloudPlan(m.api, s, changedLink),
      /reviewed Zoho link differs/,
    );
    assert.equal(
      m.creates,
      1,
      "A conflicting reviewed link cannot create or replace an invoice",
    );
  }
  // Remote accepted a write but its response vanished. Recovery reads the same record.
  {
    const m = simulatedApi(plan),
      s = new MemoryOperations();
    m.loseCreate();
    await assert.rejects(
      executeCloudPlan(m.api, s, plan),
      (e) => e instanceof CloudReview && e.uncertain,
    );
    const verified = await executeCloudPlan(m.api, s, plan);
    assert.ok(verified);
    assert.equal(m.creates, 1);
    assert.equal(m.activations, 1);
    assertRecovery("lost_acknowledgement", verified ? "recovered" : null, m.creates - 1);
  }
  {
    const m = simulatedApi(plan),
      s = new MemoryOperations();
    m.loseActivation();
    await assert.rejects(executeCloudPlan(m.api, s, plan), CloudReview);
    await executeCloudPlan(m.api, s, plan);
    assert.equal(m.creates, 1);
    assert.equal(m.activations, 1);
  }
  // Process died after the fence and before POST. Absence is not permission to resend.
  {
    const m = simulatedApi(plan),
      s = new MemoryOperations();
    const { planHash } = await import("../lib/bridge/zoho/transport");
    await s.begin(plan.key, planHash(plan));
    await assert.rejects(executeCloudPlan(m.api, s, plan), (error) => {
      assert.match(String(error), /unknown outcome/);
      assertRecovery("ambiguous_external_outcome", cloudJobFailure(error).status === "uncertain" ? "held" : null, m.creates);
      return true;
    });
    assert.equal(m.creates, 0);
  }
  {
    const m = simulatedApi(plan),
      s = new MemoryOperations();
    const results = await Promise.allSettled([
      executeCloudPlan(m.api, s, plan),
      executeCloudPlan(m.api, s, plan),
    ]);
    assert(results.some((r) => r.status === "fulfilled"));
    assert.equal(m.creates, 1);
  }
  for (const corrupt of [
    (r: any) => (r.customer_id = "999"),
    (r: any) => (r.total = 999),
    (r: any) => (r.line_items[0].quantity = 2),
    (r: any) => (r.line_items[0].tax_id = "99"),
    (r: any) => (r.line_items[0].account_id = "99"),
    (r: any) => (r.is_inclusive_tax = true),
  ]) {
    const m = simulatedApi(plan),
      s = new MemoryOperations(),
      remote = remoteFor(plan);
    corrupt(remote);
    m.records.set("801", remote);
    await assert.rejects(executeCloudPlan(m.api, s, plan), CloudReview);
    assert.equal(m.creates, 0);
  }
  {
    const m = simulatedApi(plan),
      s = new MemoryOperations();
    m.records.set("801", remoteFor(plan, "801"));
    m.records.set("802", remoteFor(plan, "802"));
    await assert.rejects(executeCloudPlan(m.api, s, plan), /Multiple/);
    assert.equal(m.creates, 0);
  }
  {
    const m = simulatedApi(plan),
      s = new MemoryOperations();
    m.breakLookup();
    await assert.rejects(executeCloudPlan(m.api, s, plan), /read failed/);
    assert.equal(m.creates, 0);
  }
  {
    const m = simulatedApi(plan),
      s = new MemoryOperations();
    await executeCloudPlan(m.api, s, plan);
    await assert.rejects(
      executeCloudPlan(m.api, s, {
        ...plan,
        body: { ...plan.body, adjustment: 2 },
      }),
      /changed after/,
    );
    assert.equal(m.creates, 1);
  }
  assert.throws(() => documentPlan("purchase", voucher, [], id(1)), /mapping/);
  console.log(
    "PASS cloud transport: all seven posting kinds, financial read-back, replay, simultaneous attempts, lost create/status responses, crash fence, conflicting mappings, exact identity/tax/account checks and no blind repost",
  );
}
async function clientCases() {
  assert.throws(
    () =>
      assertOAuthContext(
        { businessId: "a", userId: "owner" },
        { businessId: "b", userId: "owner" },
      ),
    /business or user changed/,
  );
  assert.throws(
    () =>
      assertOAuthContext(
        { businessId: "a", userId: "owner" },
        { businessId: "a", userId: "other" },
      ),
    /business or user changed/,
  );
  const originalFetch = global.fetch;
  let calls = 0;
  const options = {
    path: "/invoices",
    organizationId: "100",
    accessToken: "test-only",
    apiDomain: "https://www.zohoapis.in",
    body: { customer_id: "101" },
  };
  try {
    for (const failure of ["network", "server", "unreadable", "rate"]) {
      calls = 0;
      global.fetch = async () => {
        calls++;
        if (failure === "network") throw Error("connection lost");
        return new Response(
          failure === "unreadable"
            ? "not json"
            : JSON.stringify({ code: 100, message: "provider rejected" }),
          {
            status: failure === "server" ? 503 : failure === "rate" ? 429 : 200,
            headers: { "Content-Type": "application/json" },
          },
        );
      };
      await assert.rejects(new ZohoBooksClient().post(options));
      assert.equal(calls, 1, `${failure} must not retry POST`);
    }
    calls = 0;
    global.fetch = async (input) => {
      calls++;
      const url = new URL(String(input));
      assert.equal(url.pathname, "/books/v3/invoices");
      assert.equal(url.searchParams.get("organization_id"), "100");
      return Response.json({ code: 0, invoices: [] });
    };
    await new ZohoBooksClient().get(options);
    assert.equal(calls, 1);
    assert.throws(() => booksApiBase("https://evil.invalid"));
    assert.throws(() =>
      trustedZohoHost("https://accounts.zoho.in@evil.invalid", "accounts"),
    );
    assert.throws(() => booksApiBase("https://www.zohoapis.in/redirect"));
    assert.throws(() =>
      assertZohoRegionPair(
        "https://accounts.zoho.in",
        "https://www.zohoapis.com",
      ),
    );
    await assert.rejects(
      new ZohoBooksClient().get({
        ...options,
        query: { organization_id: "999" },
      }),
      /override/,
    );
    assert.equal(calls, 1);
  } finally {
    global.fetch = originalFetch;
  }
  const p = {
    payment_id: "100",
    customer_id: "101",
    account_id: "203",
    date: "2026-10-01",
    currency_code: "INR",
    amount: 50,
    invoices: [{ invoice_id: "900", amount_applied: 50 }],
    reference_number: "EXTERNAL-1",
  };
  assert.equal(
    receiptProof(p).hash,
    receiptProof({ ...p, customer_name: "Display name changes" }).hash,
  );
  assert.notEqual(
    receiptProof(p).hash,
    receiptProof({
      ...p,
      amount: 60,
      invoices: [{ invoice_id: "900", amount_applied: 60 }],
    }).hash,
  );
  assert.throws(
    () => receiptProof({ ...p, invoices: [...p.invoices, ...p.invoices] }),
    /Multi-invoice/,
  );
  assert.throws(() => receiptProof({ ...p, currency_code: "USD" }), /currency/);
  assert.throws(
    () => cloudOwner({ canManage: false, role: "viewer" } as any),
    /owner or admin/,
  );
  console.log(
    "PASS HTTP and security: REST v3, data-center/SSRF guards, no POST retries, fixed organization, receipt fingerprints, currency/allocation boundaries and owner authorization",
  );
}
async function sourceCases() {
  const group = id(10),
    business = id(11),
    branch = id(12),
    customer = id(13),
    supplier = id(14),
    item = id(15),
    visit = id(16),
    saleId = id(17),
    purchaseId = id(18),
    receipt = id(19),
    salesReturn = id(20),
    purchaseReturn = id(21),
    refund = id(22),
    supplierPayment = id(23),
    event = id(24),
    line = id(25),
    conn = id(26);
  const doc = {
    id: id(100),
    form: "si",
    confirmed: true,
    h: { date: "2026-10-01", godown: id(99) },
    lines: [
      {
        id: line,
        pid: item,
        name: "Fixture item",
        code: "UNCHANGED-CODE",
        qty: 1,
        unit: "pcs",
        rate: 200,
        gst: 5,
      },
    ],
    conf: {},
    history: [],
  };
  const sale = {
    id: visit,
    sale_id: saleId,
    status: "confirmed",
    business_id: business,
    business_group_id: group,
    company_entity_id: branch,
    customer_id: customer,
    total: 210,
    document: { id: visit, document: doc },
  };
  const pdoc = {
    id: id(28),
    recordId: purchaseId,
    form: "pe",
    confirmed: true,
    h: {
      company_entity_id: branch,
      party: supplier,
      date: "2026-10-01",
      bill_no: "EXISTING-PURCHASE",
      godown: id(99),
      purchase_stage: "posted",
    },
    lines: [
      {
        id: line,
        pid: item,
        name: "Fixture item",
        code: "UNCHANGED-CODE",
        qty: 2,
        unit: "pcs",
        rate: 100,
        gst: 5,
      },
    ],
    conf: {},
    history: [],
  };
  const purchase = {
    id: purchaseId,
    business_group_id: group,
    company_entity_id: branch,
    supplier_id: supplier,
    invoice_number: "EXISTING-PURCHASE",
    invoice_date: "2026-10-01",
    subtotal: 200,
    tax_total: 10,
    total: 210,
    status: "confirmed",
    raw_ocr_payload: { voucher_document: pdoc },
  };
  const rc = {
      id: receipt,
      visit_id: visit,
      event_id: id(30),
      amount: 50,
      mode: "Cash",
      status: "staff_recorded",
    },
    rf = {
      id: refund,
      visit_id: visit,
      event_id: event,
      amount: 210,
      mode: "Refund",
      status: "staff_recorded",
    },
    ret = {
      return_id: salesReturn,
      visit_id: visit,
      line_id: line,
      event_id: event,
      quantity: 1,
      amount: 210,
      outcome: "Refund",
    };
  const pr = {
      id: purchaseReturn,
      purchase_entry_id: purchaseId,
      supplier_id: supplier,
      product_id: item,
      quantity: 1,
      total_amount: 105,
      status: "posted",
    },
    pay = {
      id: supplierPayment,
      purchase_id: purchaseId,
      supplier_id: supplier,
      company_entity_id: branch,
      amount: 50,
      mode: "Cash",
      accounting_date: "2026-10-01",
      business_id: business,
    };
  const links = [
    ["customer", customer, "101"],
    ["supplier", supplier, "102"],
    ["item", item, "301"],
    ["sales_invoice", saleId, "901"],
    ["purchase_entry", purchaseId, "902"],
    ["sales_return", salesReturn, "903"],
  ].map(([local_entity_type, local_entity_id, remote_entity_id]) => ({
    business_id: business,
    connection_id: conn,
    local_entity_type,
    local_entity_id,
    remote_entity_id,
    sync_status: "synced",
  }));
  const tables: Record<string, Record<string, any>[]> = {
    business_groups: [
      { id: group, auth_business_id: business, is_demo: false },
    ],
    accounting_field_mappings: mappings.map((m) => ({
      ...m,
      business_id: business,
      connection_id: conn,
    })),
    accounting_entity_links: links,
    customers: [{ id: customer, business_group_id: group }],
    external_parties: [{ id: supplier, business_group_id: group }],
    products: [
      { id: item, business_group_id: group, internal_code: "UNCHANGED-CODE" },
    ],
    inventory_units: [{ id: id(98), barcode: "UNCHANGED-BARCODE" }],
    sales_visits: [sale],
    sale_entries: [
      { id: saleId, business_group_id: group, invoice_number: "EXISTING-SALE" },
    ],
    sales_receipts: [rc, rf],
    sales_return_resolutions: [ret],
    sales_returns: [
      {
        id: salesReturn,
        sale_id: saleId,
        business_group_id: group,
        status: "posted",
        product_id: item,
        quantity: 1,
        refund_amount: 210,
      },
    ],
    purchase_entries: [purchase],
    purchase_line_items: [
      {
        purchase_entry_id: purchaseId,
        product_id: item,
        quantity: 2,
        unit: "pcs",
        rate: 100,
        gst_rate: 5,
        line_total: 210,
      },
    ],
    purchase_returns: [pr],
    purchase_payments: [pay],
  };
  const before = JSON.stringify(tables);
  const db = {
    from(table: string) {
      const filters: Array<[string, unknown]> = [];
      const all = () => ({
        data: (tables[table] || []).filter((r) =>
          filters.every(([k, v]) => r[k] === v),
        ),
        error: null,
      });
      const query = {
        select() {
          return query;
        },
        eq(k: string, v: unknown) {
          filters.push([k, v]);
          return query;
        },
        limit() {
          return query;
        },
        order() {
          return query;
        },
        in() {
          return query;
        },
        single: async () => {
          const r = all();
          return {
            data: r.data.length === 1 ? r.data[0] : null,
            error: r.data.length === 1 ? null : { message: "ambiguous" },
          };
        },
        maybeSingle: async () => {
          const r = all();
          return {
            data: r.data[0] || null,
            error: r.data.length > 1 ? { message: "ambiguous" } : null,
          };
        },
        then(resolve: any, reject: any) {
          return Promise.resolve(all()).then(resolve, reject);
        },
      };
      return query;
    },
  };
  const salePlan = documentPlan("sale", voucher, mappings, saleId),
    purPlan = documentPlan(
      "purchase",
      {
        ...voucher,
        party: { name: "102" },
        lines: [{ ...voucher.lines[0], quantity: 2, rate: 100 }],
      },
      mappings,
      purchaseId,
    );
  const api: ZohoApi = {
    post: async () => {
      throw Error("Source planning must never write");
    },
    list: async () => [],
    get: async (path) => {
      const n = path.split("/").at(-1);
      if (path === "/contacts/101")
        return {
          contact: {
            contact_id: "101",
            contact_type: "customer",
            status: "active",
          },
        };
      if (path === "/contacts/102")
        return {
          contact: {
            contact_id: "102",
            contact_type: "vendor",
            status: "active",
          },
        };
      if (path === "/items/301")
        return { item: { item_id: "301", unit: "pcs", status: "active" } };
      if (path.includes("/chartofaccounts/"))
        return {
          chart_of_account: {
            account_id: n,
            account_type:
              n === "201" ? "income" : n === "202" ? "expense" : "cash",
            is_active: true,
          },
        };
      if (path === "/settings/taxgroups/55")
        return { tax_group: { taxes: ["51", "52"] } };
      if (path.includes("/settings/taxes/"))
        return {
          tax: {
            tax_specific_type: n === "51" ? "cgst" : "sgst",
            tax_percentage: 2.5,
          },
        };
      if (path === "/invoices/901")
        return { invoice: remoteFor(salePlan, "901") };
      if (path === "/bills/902") return { bill: remoteFor(purPlan, "902") };
      if (path === "/creditnotes/903")
        return { creditnote: { customer_id: "101", total: 210 } };
      throw Error(`Unexpected fixture read ${path}`);
    },
  };
  const make = (
    kind: CloudJob["kind"],
    record_id: string,
    snapshot: Record<string, any>,
  ) => ({
    id: randomUUID(),
    business_id: business,
    connection_id: conn,
    company_entity_id: branch,
    organization_id: "100",
    kind,
    record_id,
    snapshot,
    claim_token: randomUUID(),
    status: "processing",
  });
  const cases = [
    make("sale", visit, structuredClone(sale)),
    make("purchase", purchaseId, structuredClone(pdoc)),
    make("receipt", receipt, { record: rc, date: "2026-10-01" }),
    make("sales_return", salesReturn, { resolution: ret, date: "2026-10-01" }),
    make("refund", refund, { record: rf, date: "2026-10-01", mode: "Cash" }),
    make("supplier_payment", supplierPayment, {
      record: pay,
      date: "2026-10-01",
    }),
    make("purchase_return", purchaseReturn, { record: pr, date: "2026-10-01" }),
  ];
  for (const job of cases) {
    const plans = await cloudPlans(job, db as any, api);
    assert.equal(plans.length, 1);
    assert(plans[0].expected.total > 0);
  }
  assert.equal(
    JSON.stringify(tables),
    before,
    "Planning does not mutate canonical rows, codes or barcodes",
  );
  await assert.rejects(
    cloudPlans({ ...cases[0], company_entity_id: id(999) }, db as any, api),
    /canonical/,
  );
  await assert.rejects(
    cloudPlans(
      { ...cases[0], snapshot: { ...sale, total: 999 } },
      db as any,
      api,
    ),
    /changed after/,
  );
  const purchasePlan = (await cloudPlans(cases[1], db as any, api))[0];
  assert.equal(purchasePlan.body.bill_number, "EXISTING-PURCHASE");
  assert.equal(purchasePlan.path, "/bills");
  assert.equal(
    (await cloudPlans(cases.at(-1)!, db as any, api))[0].path,
    "/vendorcredits",
  );
  console.log(
    "PASS canonical planning: saved inclusive/exclusive totals, exact approved masters/units, original invoice links, receipts/refunds/payments/returns, branch isolation and unchanged codes/barcodes",
  );
  // Posting check: the same fixture, read-only.
  const connection = { id: conn, provider_organization_id: "100" } as any;
  const preview = (over: Partial<ZohoApi> = {}) =>
    previewPosting(db as any, connection, business, group, branch, { ...api, ...over });
  const result = async (over: Partial<ZohoApi> = {}) =>
    Object.fromEntries((await preview(over)).rows.map((r) => [r.kind, r]));
  let checked = await result();
  assert.equal(checked.sale.result, "matches");
  assert.equal(checked.sale.number, "EXISTING-SALE");
  assert.equal(checked.sale.total, 210);
  assert.equal(checked.purchase.result, "matches");
  checked = await result({
    get: async (path, q) => {
      const body = await api.get(path, q);
      return path === "/invoices/901" ? { invoice: { ...body.invoice, total: 999 } } : body;
    },
  });
  assert.equal(checked.sale.result, "differs");
  assert.equal(checked.purchase.result, "matches", "one bad document does not hide another");
  const saved = tables.accounting_entity_links;
  tables.accounting_entity_links = saved.filter((l) => !["sales_invoice", "purchase_entry"].includes(l.local_entity_type));
  checked = await result();
  assert.equal(checked.sale.result, "ready");
  assert.equal(checked.purchase.result, "ready");
  tables.accounting_entity_links = saved.filter((l) => l.local_entity_type !== "customer");
  checked = await result();
  assert.equal(checked.sale.result, "review");
  assert.match(checked.sale.detail!, /not linked to Zoho yet/);
  tables.accounting_entity_links = saved;
  await assert.rejects(
    preview({ get: async () => { throw new AccountingError("Zoho authentication failed", { code: "auth_failed" }); } }),
    /authentication/,
    "an expired sign-in is not reported as a document problem",
  );
  assert.equal(JSON.stringify(tables), before, "The check changes nothing");
  assert.equal(PREVIEW_LIMIT, 5);
  let posts = 0;
  await assert.rejects(readOnlyApi({ ...api, post: async () => { posts++; return {}; } }).post("/invoices", {}), /never writes/);
  assert.equal(posts, 0);
  console.log("PASS posting check: ready, matching, different and unlinked documents; no writes even with the lock open; outages stop the check");
}
async function main() {
  await clientCases();
  await transportCases();
  await sourceCases();
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
