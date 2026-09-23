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
  resetAccountingMemoryForTests,
  upsertAccountingConnection,
  upsertEntityLink,
  claimPendingSyncEvents,
  completeSyncEvent,
} from "../lib/integrations/accounting/repository";
import { AccountingService } from "../lib/integrations/accounting/service";

process.env.ZOHO_TOKEN_ENCRYPTION_KEY = Buffer.from(createHash("sha256").update("test-key").digest()).toString("base64");
// Keep repository on in-memory backend — never write fixture ids like "biz-1" to staging UUIDs.
process.env.ACCOUNTING_USE_MEMORY = "1";

function section(name: string) {
  console.log(`\n✓ ${name}`);
}

async function main() {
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
    await completeSyncEvent(claimed[0].id, { status: "failed", last_error: "Zoho down" });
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
    assert.equal(booksApiBase("https://www.zohoapis.in"), "https://www.zohoapis.in/books/v4");
    assert.equal(booksApiBase("https://www.zohoapis.eu"), "https://www.zohoapis.eu/books/v4");
  }

  console.log("\nAll accounting integration tests passed.\n");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
