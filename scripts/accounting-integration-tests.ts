/**
 * Accounting integration unit tests (no live Zoho).
 * Run: npm run test:accounting
 */
import assert from "node:assert/strict";
import { createHash, createHmac } from "node:crypto";
import {
  decryptSecret,
  encryptSecret,
  generateOAuthState,
} from "../lib/integrations/accounting/crypto";
import { AccountingError } from "../lib/integrations/accounting/errors";
import { assertOAuthStateMatch } from "../lib/integrations/accounting/providers/zoho-books/oauth-state";
import {
  mapCustomerToZohoContact,
  mapItemToZohoItem,
  mapPurchaseToZohoBill,
  mapSalesInvoiceToZoho,
  mapSalesReturnToZohoCreditNote,
  mapSupplierToZohoVendor,
  scoreContactMatch,
  scoreItemMatch,
} from "../lib/integrations/accounting/providers/zoho-books/mapper";
import { verifyZohoWebhookSignature } from "../lib/integrations/accounting/providers/zoho-books/webhooks";
import { booksApiBase } from "../lib/integrations/accounting/providers/zoho-books/config";
import { eventTypeForEntity, gstLocalKey, nextAttemptAt } from "../lib/integrations/accounting/mappings";
import {
  enqueueSyncEvent,
  getEntityLink,
  listSyncAttemptsForTests,
  resetAccountingMemoryForTests,
  upsertAccountingConnection,
  upsertEntityLink,
  claimPendingSyncEvents,
  completeSyncEvent,
} from "../lib/integrations/accounting/repository";
import { AccountingService } from "../lib/integrations/accounting/service";
import { processAccountingOutbox } from "../lib/integrations/accounting/sync-engine";
import { ZohoBooksConnector } from "../lib/integrations/accounting/providers/zoho-books/connector";
import { decideRemoteWrite, externalReference, PROCESSING_STALE_MS } from "../lib/integrations/accounting/idempotency";
import { reportFromCache } from "../lib/integrations/accounting/reports";
import { TallyPrimeConnector, tallyVoucherXml } from "../lib/integrations/accounting/providers/tally-prime/connector";
import { listRecentSyncEvents } from "../lib/integrations/accounting/repository";

import { assertRecovery } from "./recovery-conformance";

process.env.ZOHO_TOKEN_ENCRYPTION_KEY = Buffer.from(createHash("sha256").update("test-key").digest()).toString("base64");
// Keep repository on in-memory backend — never write fixture ids like "biz-1" to staging UUIDs.
process.env.ACCOUNTING_USE_MEMORY = "1";

async function claimAfterWorkerTimeout(limit: number, businessId?: string) {
  const now = Date.now;
  Date.now = () => now() + PROCESSING_STALE_MS + 1_000;
  try {
    return await claimPendingSyncEvents(limit, businessId);
  } finally {
    Date.now = now;
  }
}

function section(name: string) {
  console.log(`\n✓ ${name}`);
}

async function main() {
  // This suite exercises posting itself. The lock has its own suite: zoho-write-lock-tests.ts.
  process.env.ZOHO_BOOKS_WRITES = "on";
  section("token encryption round-trip");
  {
    const plain = "refresh-token-secret-value";
    const enc = encryptSecret(plain);
    assert.notEqual(enc, plain);
    assert.match(enc, /^v1:/);
    assert.equal(decryptSecret(enc), plain);
  }

  section("oauth state generation + validation");
  {
    const state = generateOAuthState();
    assert.ok(state.length > 16);
    assert.throws(() => assertOAuthStateMatch(state, "wrong"), AccountingError);
    assert.doesNotThrow(() => assertOAuthStateMatch(state, state));
  }

  section("customer / supplier / item mappers");
  {
    const customer = mapCustomerToZohoContact({
      id: "c1",
      name: "Walk-in",
      phone: "999",
      gstin: "29AAAAA0000A1Z5",
    });
    assert.equal(customer.contact_type, "customer");
    assert.equal(customer.gst_no, "29AAAAA0000A1Z5");
    assert.ok(!("preferred_colours" in customer));

    const vendor = mapSupplierToZohoVendor({ id: "s1", name: "Rajesh Textiles", gstin: "27BBBBB0000B1Z5" });
    assert.equal(vendor.contact_type, "vendor");

    const item = mapItemToZohoItem({
      id: "i1",
      name: "Blue Saree",
      sku: "RJ-001",
      saleRate: 12000,
      gstRate: 5,
    });
    assert.equal(item.sku, "RJ-001");
    assert.ok(!("visual_embedding" in item));
  }

  section("invoice / bill / return mappers");
  {
    const invoice = mapSalesInvoiceToZoho({
      invoice: {
        id: "sale-1",
        reference: "S-1",
        customerId: "c1",
        invoiceDate: "2026-03-20",
        lines: [{ itemId: "i1", quantity: 1, rate: 1000, gstRate: 5 }],
      },
      customerRemoteId: "z-c-1",
      lineItemRemoteIds: [{ itemId: "i1", remoteId: "z-i-1", taxId: "tax-5" }],
    });
    assert.equal(invoice.customer_id, "z-c-1");
    assert.equal(invoice.reference_number, "SATVASEEKR-SALE-sale-1");

    const bill = mapPurchaseToZohoBill({
      purchase: {
        id: "p1",
        reference: "P-1",
        supplierId: "s1",
        billDate: "2026-03-20",
        lines: [{ itemId: "i1", quantity: 2, rate: 500 }],
      },
      vendorRemoteId: "z-v-1",
      lineItemRemoteIds: [{ itemId: "i1", remoteId: "z-i-1" }],
    });
    assert.equal(bill.vendor_id, "z-v-1");

    const credit = mapSalesReturnToZohoCreditNote({
      ret: {
        id: "sr1",
        reference: "SR-1",
        customerId: "c1",
        returnDate: "2026-03-21",
        lines: [{ itemId: "i1", quantity: 1, rate: 1000 }],
      },
      customerRemoteId: "z-c-1",
      invoiceRemoteId: "z-inv-1",
      lineItemRemoteIds: [{ itemId: "i1", remoteId: "z-i-1" }],
    });
    assert.equal(credit.invoice_id, "z-inv-1");
  }

  section("match scoring");
  {
    const contact = scoreContactMatch(
      { name: "Asha", phone: "98111", gstin: "29AAAAA0000A1Z5" },
      { contact_name: "Asha", phone: "98111", gst_no: "29AAAAA0000A1Z5" },
    );
    assert.ok(contact.score >= 100);
    const item = scoreItemMatch({ name: "Saree", sku: "SKU-1" }, { name: "Other", sku: "SKU-1" });
    assert.equal(item.score, 100);
  }

  section("webhook signature rejection");
  {
    process.env.ZOHO_WEBHOOK_SECRET = "whsec";
    const body = '{"event":"invoice.updated"}';
    const good = createHmac("sha256", "whsec").update(body).digest("hex");
    assert.equal(verifyZohoWebhookSignature({ rawBody: body, signatureHeader: good }), true);
    assert.equal(verifyZohoWebhookSignature({ rawBody: body, signatureHeader: "deadbeef" }), false);
    assert.equal(verifyZohoWebhookSignature({ rawBody: body, signatureHeader: null }), false);
  }

  section("event mapping + backoff");
  {
    assert.equal(eventTypeForEntity("sales_invoice"), "SALES_INVOICE_POST");
    assert.equal(gstLocalKey(5), "gst_5");
    const a = Date.parse(nextAttemptAt(1));
    assert.ok(a > Date.now());
  }

  section("idempotent entity links + outbox does not block");
  {
    resetAccountingMemoryForTests();
    const connection = await upsertAccountingConnection({
      business_id: "biz-1",
      provider: "zoho_books",
      status: "connected",
      provider_organization_id: "org-1",
    });
    await upsertEntityLink({
      business_id: "biz-1",
      connection_id: connection.id,
      local_entity_type: "customer",
      local_entity_id: "c1",
      remote_entity_type: "contact_customer",
      remote_entity_id: "z-c-1",
    });
    const again = await upsertEntityLink({
      business_id: "biz-1",
      connection_id: connection.id,
      local_entity_type: "customer",
      local_entity_id: "c1",
      remote_entity_type: "contact_customer",
      remote_entity_id: "z-c-1",
    });
    const link = await getEntityLink(connection.id, "customer", "c1");
    assert.equal(link?.remote_entity_id, "z-c-1");
    assert.equal(again.remote_entity_id, "z-c-1");

    const event = await enqueueSyncEvent({
      business_id: "biz-1",
      connection_id: connection.id,
      event_type: "CUSTOMER_UPSERT",
      entity_type: "customer",
      entity_id: "c1",
      payload_snapshot: { id: "c1", name: "Asha" },
    });
    assert.equal(event.status, "pending");

    const claimed = await claimPendingSyncEvents(5);
    assert.equal(claimed.length, 1);
    assert.equal(await completeSyncEvent(claimed[0], { status: "failed", last_error: "Zoho down" }), true);
  }

  section("AccountingService sanitize never exposes tokens");
  {
    const sanitized = AccountingService.sanitizeConnection({
      id: "x",
      business_id: "b",
      provider: "zoho_books",
      status: "connected",
      provider_account_id: null,
      provider_organization_id: "o",
      provider_organization_name: "Org",
      api_domain: "https://www.zohoapis.in",
      accounts_server: "https://accounts.zoho.in",
      data_center: "in",
      encrypted_refresh_token: "SECRET",
      access_token_ciphertext: "SECRET",
      access_token_expires_at: null,
      granted_scopes: null,
      connected_by: null,
      connected_at: null,
      last_successful_sync_at: null,
      last_error_at: null,
      last_error_message: null,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    });
    assert.ok(!("encrypted_refresh_token" in sanitized));
    assert.ok(!("access_token_ciphertext" in sanitized));
    assert.equal(sanitized.apiDomain, "https://www.zohoapis.in");
  }

  section("multi-data-center api domain is stored as-is");
  {
    assert.equal(booksApiBase("https://www.zohoapis.in"), "https://www.zohoapis.in/books/v3");
    assert.equal(booksApiBase("https://www.zohoapis.eu"), "https://www.zohoapis.eu/books/v3");
  }

  section("repeated enqueue keeps one open event");
  {
    resetAccountingMemoryForTests();
    const first = await enqueueSyncEvent({
      business_id: "biz-1",
      connection_id: null,
      event_type: "PURCHASE_BILL_POST",
      entity_type: "purchase_entry",
      entity_id: "pur-1",
      status: "awaiting_connection",
    });
    const second = await enqueueSyncEvent({
      business_id: "biz-1",
      connection_id: "conn-1",
      event_type: "PURCHASE_BILL_POST",
      entity_type: "purchase_entry",
      entity_id: "pur-1",
    });
    assert.equal(second.id, first.id);
    assert.equal((await listRecentSyncEvents("biz-1")).length, 1);
  }

  section("uncertain remote lookup does not authorize a second create");
  {
    assert.equal(decideRemoteWrite({ lookupUncertain: true }), "defer");
    assert.equal(decideRemoteWrite({ lookedUpRemoteId: "bill-9" }), "reuse");
    assert.equal(decideRemoteWrite({ existingRemoteId: "bill-1", lookupUncertain: true }), "reuse");
    assert.equal(decideRemoteWrite({}), "create");
    assert.equal(externalReference("purchase", "pur-1"), "SATVASEEKR-PUR-pur-1");
  }

  section("reports do not invent figures");
  {
    const empty = reportFromCache("profit_and_loss", []);
    assert.equal(empty.source, "unavailable");
    assert.equal(empty.figures, null);
    const cached = reportFromCache("profit_and_loss", [{
      provider: "zoho_books",
      organization_id: "org-1",
      remote_id: "pl-1",
      remote_type: "report_profit_and_loss",
      currency: "INR",
      basis: "accrual",
      period_start: "2026-04-01",
      period_end: "2026-04-30",
      retrieved_at: "2026-05-01T00:00:00.000Z",
      normalized: { figures: { net_profit: 1200 }, lines: [{ remoteId: "pl-1", label: "Net profit", amount: 1200 }] },
    }]);
    assert.equal(cached.figures?.net_profit, 1200);
    assert.equal(cached.basis, "accrual");
  }

  section("tally connector does not post");
  {
    const tally = new TallyPrimeConnector(false);
    const result = await tally.syncPurchaseEntry({
      id: "pur-1",
      reference: "INV-1",
      supplierId: "s1",
      billDate: "2026-04-01",
      lines: [],
    });
    assert.equal(result.ok, false);
    assert.equal(result.status, "requires_review");
    const xml = tallyVoucherXml({ voucherType: "Purchase", reference: "A&B", party: "Mill", amount: 10 });
    assert.ok(xml.includes("A&amp;B"));
    assert.ok(!xml.includes("A&B<"));
  }

  section("enqueue without a connection is kept for later");
  {
    resetAccountingMemoryForTests();
    const result = await AccountingService.enqueueAfterOperationalSuccess({
      businessId: "biz-9",
      entityType: "sales_invoice",
      entityId: "sale-1",
      payloadSnapshot: { id: "sale-1" },
    });
    assert.equal(result.enqueued, true);
    const rows = await listRecentSyncEvents("biz-9");
    assert.equal(rows[0]?.status, "awaiting_connection");
    const claimed = await claimPendingSyncEvents(5);
    assert.equal(claimed.length, 0);
  }

  section("a timed-out master sync is eligible for another claim");
  {
    resetAccountingMemoryForTests();
    await enqueueSyncEvent({
      business_id: "biz-1",
      connection_id: "c1",
      event_type: "ITEM_UPSERT",
      entity_type: "item",
      entity_id: "item-2",
    });
    const first = await claimPendingSyncEvents(1);
    assert.equal(first.length, 1);
    const second = await claimAfterWorkerTimeout(1);
    assert.equal(second[0]?.id, first[0].id);
    assert.equal(second[0]?.status, "processing");
    assertRecovery("expired_claim", second[0]?.id === first[0].id ? "recovered" : null, second.length - 1);
  }

  section("scoped worker cannot reclaim another business's stale event");
  {
    resetAccountingMemoryForTests();
    for (const business of ["biz-1", "biz-2"]) {
      await enqueueSyncEvent({ business_id: business, connection_id: "c1", event_type: "ITEM_UPSERT", entity_type: "item", entity_id: "item-scoped" });
    }
    assert.equal((await claimPendingSyncEvents(10)).length, 2);
    const before = { ...(await listRecentSyncEvents("biz-2"))[0] };
    const retried = await claimAfterWorkerTimeout(10, "biz-1");
    assert.equal(retried.length, 1);
    assert.equal(retried[0].business_id, "biz-1");
    assert.deepEqual((await listRecentSyncEvents("biz-2"))[0], before);
  }


  section("late accounting results cannot complete another worker's claim");
  {
    resetAccountingMemoryForTests();
    const event = await enqueueSyncEvent({
      business_id: "biz-1", connection_id: "c1", event_type: "ITEM_UPSERT",
      entity_type: "item", entity_id: "stale-completion-fixture",
    });
    const [stale] = await claimPendingSyncEvents(1, "biz-1");
    const [replacement] = await claimAfterWorkerTimeout(1, "biz-1");
    assert.equal(stale.attempt_count, 1, "the original worker holds a claim snapshot");
    assert.equal(replacement.attempt_count, 2);
    const latest = () => listRecentSyncEvents("biz-1").then(rows => ({ ...rows[0] }));
    const before = await latest();

    assert.equal(await completeSyncEvent(stale, { status: "synced", remote_entity_id: "late-remote" }), false);
    assert.equal(await completeSyncEvent(stale, { status: "failed", last_error: "late failure" }), false);
    assert.deepEqual(await latest(), before, "stale outcomes must leave the newer pending completion intact");
    assert.deepEqual(listSyncAttemptsForTests(event.id).map(attempt => [attempt.attempt_number, attempt.status]), [[1, "failed"]]);

    assert.equal(await completeSyncEvent(replacement, { status: "synced", remote_entity_id: "winner-remote" }), true);
    assert.equal(await completeSyncEvent(stale, { status: "failed", last_error: "late failure" }), false);
    assert.equal(await completeSyncEvent(replacement, { status: "failed", last_error: "duplicate completion" }), false);
    assert.equal((await latest()).remote_entity_id, "winner-remote");
    assert.equal((await latest()).status, "synced");
    assert.deepEqual(listSyncAttemptsForTests(event.id).map(attempt => [attempt.attempt_number, attempt.status]), [[1, "failed"], [2, "synced"]]);
  }

  section("an uncertain provider write stays in reconciliation review");
  {
    resetAccountingMemoryForTests();
    const businessId = "biz-financial";
    const connection = await upsertAccountingConnection({
      business_id: businessId, provider: "zoho_books", status: "connected",
      provider_organization_id: "fixture-org", api_domain: "https://www.zohoapis.in",
      access_token_ciphertext: encryptSecret("fixture-token"),
      access_token_expires_at: new Date(Date.now() + 600_000).toISOString(),
    });
    await upsertEntityLink({
      connection_id: connection.id, business_id: businessId,
      local_entity_type: "customer", local_entity_id: "customer",
      remote_entity_type: "contact_customer", remote_entity_id: "fixture-contact",
    });
    const event = await enqueueSyncEvent({
      business_id: businessId, connection_id: connection.id, event_type: "SALES_INVOICE_POST",
      entity_type: "sales_invoice", entity_id: "uncertain-sale",
      payload_snapshot: { id: "uncertain-sale", customerId: "customer", lines: [] },
    });
    const actualFetch = globalThis.fetch;
    let posts = 0;
    let responseLost = true;
    globalThis.fetch = async (input, init) => {
      const request = new Request(input, init);
      const url = new URL(request.url);
      assert.equal(url.origin, "https://www.zohoapis.in");
      assert.equal(url.pathname, "/books/v3/invoices");
      assert.equal(url.searchParams.get("organization_id"), "fixture-org");
      const reference = responseLost ? "SATVASEEKR-SALE-uncertain-sale" : "SATVASEEKR-SALE-known-sale";
      if (request.method === "GET") {
        assert.equal(url.searchParams.get("reference_number"), reference);
        return Response.json({ invoices: [] });
      }
      assert.equal(request.method, "POST");
      const payload = await request.json();
      assert.equal(payload.reference_number, reference);
      posts += 1;
      if (responseLost) throw new Error("Synthetic lost response after POST");
      return Response.json({ invoice: { invoice_id: "known-remote-invoice" } });
    };
    try {
      assert.deepEqual(await processAccountingOutbox(1, businessId), { processed: 1, synced: 0, failed: 1 });
      assert.deepEqual(await processAccountingOutbox(1, businessId), { processed: 0, synced: 0, failed: 0 });
      assert.equal(posts, 1);
      assert.equal((await listRecentSyncEvents(businessId))[0]?.status, "requires_review");
      assert.deepEqual(listSyncAttemptsForTests(event.id).map(attempt => [attempt.attempt_number, attempt.status, attempt.uncertain]),
        [[1, "requires_review", true]]);
      responseLost = false;
      const disconnectedStore = new ZohoBooksConnector(connection, {
        getLink: async (type) => type === "customer"
          ? { remoteId: "fixture-contact", remoteType: "contact_customer" }
          : null,
        upsertLink: async () => { throw new Error("Synthetic local link failure"); },
        getTaxRemoteId: async () => null,
        getLocationRemoteId: async () => null,
        updateConnectionTokens: async () => { assert.fail("fixture must not refresh tokens"); },
      });
      const review = await disconnectedStore.syncSalesInvoice({
        id: "known-sale", customerId: "customer", invoiceDate: "2026-12-04", reference: "fixture", lines: [],
      });
      assert.equal(review.status, "requires_review");
      assert.equal(review.remoteEntityId, "known-remote-invoice");
      assert.equal(posts, 2);
    } finally {
      globalThis.fetch = actualFetch;
    }
  }

  section("Zoho invoice writes hold on lost acknowledgements and use exact-reference read-back");
  for (const responseMode of ["lost-body", "missing-id", "invalid-body", "read-back", "read-unavailable"] as const) {
    resetAccountingMemoryForTests();
    const connection = await upsertAccountingConnection({
      business_id: "biz-zoho-recovery", provider: "zoho_books", status: "connected",
      api_domain: "https://www.zohoapis.com", provider_organization_id: "fixture-org",
      access_token_ciphertext: encryptSecret("synthetic-token"),
      access_token_expires_at: new Date(Date.now() + 3_600_000).toISOString(),
    });
    await upsertEntityLink({
      business_id: connection.business_id, connection_id: connection.id, local_entity_type: "customer",
      local_entity_id: "fixture-customer", remote_entity_type: "contact_customer", remote_entity_id: "fixture-remote-customer",
    });
    const invoice = {
      id: "fixture-invoice", customerId: "fixture-customer", invoiceDate: "2026-11-30",
      reference: "fixture-reference", lines: [],
    };
    const event = await enqueueSyncEvent({
      business_id: connection.business_id, connection_id: connection.id, event_type: "SALES_INVOICE_POST",
      entity_type: "sales_invoice", entity_id: invoice.id, payload_snapshot: invoice,
    });
    const reference = `SATVASEEKR-SALE-${invoice.id}`;
    const originalFetch = globalThis.fetch;
    const requests: Array<{ method: string; reference: string | null }> = [];
    globalThis.fetch = async (input, init) => {
      const request = new Request(input, init);
      const url = new URL(request.url);
      requests.push({ method: request.method, reference: url.searchParams.get("reference_number") });
      // All I/O is intercepted. The fixture refuses even an unexpected Zoho request.
      if (url.origin !== "https://www.zohoapis.com" || url.pathname !== "/books/v3/invoices"
          || url.searchParams.get("organization_id") !== "fixture-org") {
        throw new Error("Unexpected fixture provider request");
      }
      if (request.method === "GET") {
        if (responseMode === "read-unavailable") return new Response("Unreadable fixture response");
        const invoices = responseMode === "read-back"
          ? [{ invoice_id: "different-ref", reference_number: `${reference}-other` },
             { invoice_id: "reconciled-fixture", reference_number: reference }]
          : [];
        return Response.json({ code: 0, invoices });
      }
      assert.equal(request.method, "POST");
      assert.equal((await request.json()).reference_number, reference);
      if (responseMode === "lost-body") {
        return new Response(new ReadableStream({
          start(controller) { controller.error(new Error("Fixture acknowledgement body lost")); },
        }));
      }
      return responseMode === "invalid-body" ? Response.json(null) : Response.json({ code: 0, invoice: {} });
    };

    try {
      assert.equal((await processAccountingOutbox(1, connection.business_id)).processed, 1);
      const [saved] = await listRecentSyncEvents(connection.business_id);
      const [attempt] = listSyncAttemptsForTests(event.id);
      if (responseMode === "read-back") {
        assert.equal(saved.status, "synced");
        assert.equal(saved.remote_entity_id, "reconciled-fixture");
        assertRecovery("reconciliation", saved.remote_entity_id === "reconciled-fixture" ? "reconciled" : null,
          requests.filter(req => req.method === "POST").length);
      } else if (responseMode === "read-unavailable") {
        assert.equal(saved.status, "failed");
        assert.ok(Date.parse(saved.next_attempt_at) > Date.now());
        assert.equal(attempt.uncertain, false);
        assertRecovery("retryable_failure", saved.status === "failed" ? "deferred" : null,
          requests.filter(req => req.method === "POST").length);
      } else {
        assert.equal(saved.status, "requires_review");
        assert.equal(attempt.uncertain, true);
        assert.match(saved.last_error ?? "", /reconcile.*before/i);
        assert.equal((await AccountingService.listIssues(connection.business_id))[0]?.id, event.id);
        assert.equal((await enqueueSyncEvent({
          business_id: connection.business_id, connection_id: connection.id, event_type: "SALES_INVOICE_POST",
          entity_type: "sales_invoice", entity_id: invoice.id, payload_snapshot: invoice,
        })).id, event.id, "duplicate enqueue cannot replace a held write");
      }
      assert.equal((await processAccountingOutbox(1, connection.business_id)).processed, 0);
      const posts = requests.filter(req => req.method === "POST").length;
      const held = responseMode !== "read-back" && responseMode !== "read-unavailable";
      assert.deepEqual(requests, held ? [{ method: "GET", reference }, { method: "POST", reference: null }] : [{ method: "GET", reference }]);
      if (held) {
        const disposition = saved.status === "requires_review" ? "held" : null;
        assertRecovery("ambiguous_external_outcome", disposition, posts - 1);
        assertRecovery("human_review", disposition, posts - 1);
        if (responseMode === "lost-body") {
          assertRecovery("lost_acknowledgement", disposition, posts - 1);
        }
      }
    } finally {
      globalThis.fetch = originalFetch;
    }
  }

  console.log("\nAll accounting integration tests passed.\n");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
