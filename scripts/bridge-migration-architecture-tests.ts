import assert from "node:assert/strict";
import {
  tallyHistory,
  evidenceHash,
  classifyChange,
} from "../lib/bridge/migration/history";
import { parseShopReply, shopRequest } from "../lib/bridge/erp/tally-shop";
import {
  zohoHistoryRecord,
  readZohoHistory,
  zohoHistoryResources,
} from "../lib/bridge/migration/zoho-history";
import { buildSettlementXml, TallyConnector } from "../lib/bridge/erp/tally";
import { verifyTallyWrite } from "../lib/bridge/erp/tally-readback";
import {
  historicalZohoPlan,
  historicalTallySettlement,
  verifyZohoOriginals,
  type HistoricalEvent,
} from "../lib/bridge/migration/payments";
import { executeCloudPlan } from "../lib/bridge/zoho/transport";
import type { CloudOperation } from "../lib/bridge/zoho/types";

import {
  buildAdvanceAllocationXml,
  executeZohoAdvance,
} from "../lib/bridge/migration/advance-transport";
import {
  tallyReturnBasis,
  allocateReturn,
  zohoReturnBasis,
} from "../lib/bridge/migration/return-source";
import { tallyBillPosition } from "../lib/bridge/shop-reconciliation";

async function main() {
  const wrap = (v: string) =>
    `<ENVELOPE><BODY><DATA><COLLECTION>${v}</COLLECTION></DATA></BODY></ENVELOPE>`;
  const a = parseShopReply(
    wrap(
      `<VOUCHER><GUID>native-so</GUID><MASTERID>9</MASTERID><ALTERID>1</ALTERID><VOUCHERNUMBER>SO-1</VOUCHERNUMBER><VOUCHERTYPENAME>Sales Order</VOUCHERTYPENAME><DATE>20261001</DATE><ALLINVENTORYENTRIES.LIST><STOCKITEMNAME>Kurta</STOCKITEMNAME><ORDERALLOCATIONS.LIST><ORDERNO>SO-1</ORDERNO><ORDERGUID>actual-so-guid</ORDERGUID><CUSTOMFIELD>source-only</CUSTOMFIELD></ORDERALLOCATIONS.LIST></ALLINVENTORYENTRIES.LIST></VOUCHER>`,
    ),
  );
  const so = tallyHistory("vouchers", a.records[0]);
  assert.equal(so.kind, "sales_order");
  assert(so.links.some((l) => l.value === "actual-so-guid"));
  assert.equal(
    (so.payload["ALLINVENTORYENTRIES.LIST"] as any)["ORDERALLOCATIONS.LIST"]
      .CUSTOMFIELD,
    "source-only",
  );
  const job = tallyHistory(
    "vouchers",
    {
      ...a.records[0],
      sourceId: "native-job",
      data: {
        GUID: "native-job",
        VOUCHERTYPENAME: "Custom Karigar",
        REFERENCEGUID: "actual-so-guid",
      },
    },
    new Map([["Custom Karigar", "Job Work Out Order"]]),
  );
  assert.equal(job.kind, "job_work");
  const purchase = tallyHistory("vouchers", {
    sourceId: "native-purchase",
    version: "1",
    masterId: 1,
    name: "Purchase1",
    data: {
      GUID: "native-purchase",
      VOUCHERTYPENAME: "Purchase",
      DATE: "20261001",
      NAME: "Purchase1",
    },
  });
  assert.equal(
    purchase.links.length,
    0,
    "Accounting-only business has no invented production/order links",
  );
  assert.throws(
    () =>
      tallyHistory("vouchers", {
        sourceId: "name-only",
        version: "1",
        masterId: 0,
        name: "SI1",
        data: { VOUCHERTYPENAME: "Sales" },
      }),
    /native GUID/,
  );
  const raw = tallyHistory("items", {
    sourceId: "fabric",
    version: "1",
    masterId: 2,
    name: "Silk",
    data: { GUID: "fabric", BASEUNITS: "m" },
  });
  assert(raw.unavailable.includes("item_classification"));
  assert.equal(raw.kind, "master");
  assert.equal(evidenceHash({ a: 1, b: 2 }), evidenceHash({ b: 2, a: 1 }));
  assert.equal(
    classifyChange(purchase, structuredClone(purchase), "2026-10-20"),
    "unchanged",
  );
  assert.equal(classifyChange(null, purchase, "2026-10-20"), "new_backdated");
  assert.equal(
    classifyChange(purchase, { ...purchase, cancelled: true }, null),
    "cancelled",
  );
  assert.match(
    shopRequest(
      {
        dataset: "vouchers",
        mode: "page",
        from: 0,
        to: 128,
        asOf: "2026-10-20",
      },
      "Fixture",
      "company-guid",
    ),
    /ORDERALLOCATIONS/,
  );

  const event = {
    id: "11111111-0000-4000-8000-000000000001",
    business_id: "b",
    company_id: "c",
    review_id: "r",
    actor_id: "o",
    kind: "receipt",
    accounting_date: "2026-10-22",
    mode: "Bank",
    amount_minor: 1000000,
    status: "pending",
    claim_token: "claim",
    snapshot: {
      companyKey: "100",
      connectionId: "c",
      connectionScope: "scope",
      partySourceId: "20",
      partyName: "Customer",
      allocations: [
        {
          lineId: "l1",
          amountMinor: 600000,
          billReference: "Old bill 1",
          documentId: "d1",
          sourceId: "31",
          nativeType: "invoice",
          documentHash: "h",
          partySourceId: "20",
          partyName: "Customer",
          source: {
            payload: {
              date: "2026-10-01",
              total: 50000,
              line_items: [{ item_id: "50", quantity: 1, rate: 50000 }],
              tax_total: 0,
              is_inclusive_tax: false,
            },
          },
        },
        {
          lineId: "l2",
          amountMinor: 400000,
          billReference: "Old bill 2",
          documentId: "d2",
          sourceId: "32",
          nativeType: "invoice",
          documentHash: "h",
          partySourceId: "20",
          partyName: "Customer",
          source: {
            payload: {
              date: "2026-10-01",
              total: 20000,
              line_items: [],
              tax_total: 0,
              is_inclusive_tax: false,
            },
          },
        },
      ],
    },
  } satisfies HistoricalEvent;
  const xml = buildSettlementXml(
    historicalTallySettlement(event, "Bank"),
    "Fixture",
  );
  assert.equal((xml.match(/<BILLALLOCATIONS.LIST>/g) || []).length, 2);
  assert.doesNotMatch(xml, /ALLINVENTORYENTRIES|<BILLTYPE>New Ref/);
  const connector = new TallyConnector({
    mode: "bridge_local_http",
    config: { company: "Fixture", companyGuid: "native-company" },
    mappings: {},
  });
  const response = wrap(
    xml
      .match(/<VOUCHER\b[\s\S]*?<\/VOUCHER>/)![0]
      .replace(
        /<VOUCHER\b([^>]*)>/,
        "<VOUCHER$1><REMOTEGUID>threadflo-" +
          event.id +
          "</REMOTEGUID><GUID>native-posting</GUID>",
      ),
  );
  const match = (
    connector.interpret("get_voucher", { ok: true, body: response }).data as any
  ).matches[0];
  assert(verifyTallyWrite(xml, match));
  assert.throws(
    () => verifyTallyWrite(xml, { ...match, party: "Wrong customer" }),
    /differ/,
  );
  const wrong = structuredClone(match);
  delete wrong.native;
  wrong.ledgers[0].bills[0].amount = "5999.00";
  assert.throws(() => verifyTallyWrite(xml, wrong), /differ/);
  assert.throws(
    () =>
      buildSettlementXml(
        { ...historicalTallySettlement(event, "Bank"), amount: 500 },
        "Fixture",
      ),
    /allocations/,
  );

  const plan = historicalZohoPlan(event, [
    { mapping_kind: "account", local_key: "payment:Bank", remote_id: "60" },
  ]);
  assert.equal((plan.body.invoices as any[]).length, 2);
  assert.equal(plan.path, "/customerpayments");
  const operations = new Map<string, CloudOperation>();
  let posts = 0;
  let lost = true;
  let remote: any;
  const store = {
    read: async (k: string) => operations.get(k) || null,
    begin: async (k: string, h: string) => {
      if (operations.has(k)) return false;
      operations.set(k, {
        request_hash: h,
        status: "submitting",
        remote_id: null,
      });
      return true;
    },
    complete: async (k: string, id: string) => {
      operations.set(k, {
        ...operations.get(k)!,
        status: "completed",
        remote_id: id,
      });
    },
  };
  const api = {
    list: async () => (remote ? [remote] : []),
    get: async () => ({ payment: remote }),
    post: async (_p: string, b: Record<string, unknown>) => {
      posts++;
      remote = { ...b, payment_id: "70" };
      if (lost) {
        lost = false;
        throw Error("Lost response");
      }
      return { payment: remote };
    },
  };
  await assert.rejects(executeCloudPlan(api, store, plan), /accepted/);
  assert.equal(await executeCloudPlan(api, store, plan), "70");
  assert.equal(posts, 1);
  assert.equal(await executeCloudPlan(api, store, plan), "70");
  assert.equal(posts, 1);
  const originalApi = {
    ...api,
    get: async (path: string) => {
      const a = event.snapshot.allocations.find((a) =>
        path.endsWith(a.sourceId),
      )!;
      return {
        invoice: {
          ...a.source.payload,
          invoice_id: a.sourceId,
          customer_id: "20",
          status: "sent",
          currency_code: "INR",
          balance: 30000,
        },
      };
    },
  };
  await verifyZohoOriginals(originalApi, event);
  await assert.rejects(
    verifyZohoOriginals(
      {
        ...originalApi,
        get: async () => ({
          invoice: {
            ...event.snapshot.allocations[0].source.payload,
            invoice_id: "31",
            customer_id: "wrong",
            balance: 30000,
          },
        }),
      },
      event,
    ),
    /changed/,
  );

  await assert.rejects(
    verifyZohoOriginals(
      originalApi,
      event,
      new Map([
        ["l1", 2500000],
        ["l2", 3000000],
      ]),
    ),
    /differs from the verified local bill/,
  );
  const vendorPayment = zohoHistoryResources.find(
    (r) => r[0] === "vendorpayments",
  )!;
  assert.equal(
    zohoHistoryRecord(vendorPayment, {
      payment_id: "501",
      payment_number: "ORIGINAL-PAY-005",
    }).name,
    "ORIGINAL-PAY-005",
    "Native vendor payment numbers stay searchable, not just their opaque IDs",
  );
  let pass = 0;
  const historyApi = {
    post: async () => {
      throw Error("Read-only source capture must not POST");
    },
    list: async (path: string) => {
      const descriptor = zohoHistoryResources.find((x) => path === `/${x[0]}`)!;
      return descriptor[0] === "salesorders" ? [{ salesorder_id: "91" }] : [];
    },
    get: async (path: string) =>
      path === "/organizations"
        ? (pass++,
          {
            organizations: [{ organization_id: "100", name: "Synthetic shop" }],
          })
        : {
            salesorder: {
              salesorder_id: "91",
              salesorder_number: "SO1",
              line_items: [{ item_id: "50", custom_native_field: "retained" }],
              last_modified_time: "v1",
            },
          },
  };
  const capture = await readZohoHistory(historyApi, "100");
  assert.equal(pass, 2);
  assert.equal(
    capture.records.find((r) => r.kind === "sales_order")?.payload
      .salesorder_id,
    "91",
  );
  assert(capture.manifest.unavailable.includes("native_job_work_api"));
  let modified = 0;
  await assert.rejects(
    readZohoHistory(
      {
        ...historyApi,
        get: async (path) => {
          const result = await historyApi.get(path);
          if (path !== "/organizations")
            (result as any).salesorder.last_modified_time = String(++modified);
          return result;
        },
      },
      "100",
    ),
    /changed during/,
  );
  const advanceXml = buildAdvanceAllocationXml(
    {
      id: event.id,
      side: "customer",
      amountMinor: 300000,
      date: event.accounting_date,
      party: "Customer",
      sourceReference: "OLD-ADV",
      targetReference: "NEW-1",
    },
    "Fixture",
  );
  assert.doesNotMatch(advanceXml, /ALLINVENTORY|<LEDGERNAME>Bank/);
  assert.equal((advanceXml.match(/<BILLTYPE>Agst Ref/g) || []).length, 2);
  assert.match(advanceXml, /VCHTYPE="Journal"/);
  let baseline: number | null = null,
    started = false,
    advancePosts = 0,
    applied = 0;
  const advanceStore = {
    read: async () => ({ baselineMinor: baseline, submitting: started }),
    baseline: async (n: number) => {
      baseline = n;
    },
    begin: async () => {
      if (started) return false;
      started = true;
      return true;
    },
    complete: async () => {},
  };
  const advanceApi = {
    ...api,
    get: async () => ({
      payments: applied ? [{ payment_id: "70", amount_applied: applied }] : [],
    }),
    post: async () => {
      advancePosts++;
      applied = 3000;
      throw Error("Lost application response");
    },
  };
  const advanceRequest = {
    id: event.id,
    side: "customer" as const,
    amountMinor: 300000,
    date: event.accounting_date,
    party: "20",
    sourceReference: "ADV1",
    targetReference: "NEW1",
    paymentId: "70",
    targetId: "31",
  };
  await assert.rejects(
    executeZohoAdvance(advanceApi, advanceStore, advanceRequest),
    /may have applied/,
  );
  await executeZohoAdvance(advanceApi, advanceStore, advanceRequest);
  await executeZohoAdvance(advanceApi, advanceStore, advanceRequest);
  assert.equal(
    advancePosts,
    1,
    "Existing advance is never blindly applied twice",
  );
  const original = {
    PARTYLEDGERNAME: "Customer",
    "ALLINVENTORYENTRIES.LIST": [
      {
        STOCKITEMNAME: "Linen",
        BILLEDQTY: "3 pcs",
        GSTHSNNAME: "6201",
        AMOUNT: "600",
        GSTOVRDNTAXABILITY: "Taxable",
      },
    ],
    "ALLLEDGERENTRIES.LIST": [
      { LEDGERNAME: "Customer", AMOUNT: "-630" },
      { LEDGERNAME: "CGST", AMOUNT: "15" },
      { LEDGERNAME: "SGST", AMOUNT: "15" },
    ],
  };
  const basis = tallyReturnBasis(original, 0, {
      cgst: "CGST",
      sgst: "SGST",
      igst: "IGST",
    }),
    part = allocateReturn(basis, 1, 0);
  assert.equal(part.totalMinor, 21000);
  assert.equal(allocateReturn(basis, 2, 1).totalMinor, 42000);
  assert.throws(() => allocateReturn(basis, 3, 1), /exceeds/);
  assert.equal(tallyBillPosition(original, "-200.00")?.dueMinor, 20000);
  assert.equal(tallyBillPosition(original, "500.00")?.dueMinor, 0);
  assert.throws(
    () =>
      tallyReturnBasis(
        {
          ...original,
          "ALLINVENTORYENTRIES.LIST": [
            { ...original["ALLINVENTORYENTRIES.LIST"][0], GSTHSNNAME: "" },
          ],
        },
        0,
        { cgst: "CGST", sgst: "SGST", igst: "IGST" },
      ),
    /HSN/,
  );
  assert.throws(
    () =>
      zohoReturnBasis(
        {
          currency_code: "INR",
          line_items: [
            {
              line_item_id: "1",
              item_id: "2",
              quantity: 1,
              unit: "pcs",
              hsn_or_sac: "6201",
              item_total: 100,
              tax_id: "3",
              tax_percentage: 5,
            },
          ],
        },
        0,
      ),
    /taxable amount/,
  );
  console.log(
    "BRG-007 provider simulations passed: native order/job evidence, accounting-only contrast, no fabricated lineage, split historical payments, exact Tally readback, Zoho timeout recovery with one POST, native detail capture/drift and company fencing.",
  );
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
