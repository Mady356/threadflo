import type { AccountingConnector } from "@/lib/integrations/accounting/connector";
import { AccountingError, isAccountingError } from "@/lib/integrations/accounting/errors";
import type {
  AccountingConnection,
  AccountingCustomerPayload,
  AccountingItemPayload,
  AccountingOrganization,
  AccountingPurchasePayload,
  AccountingPurchaseReturnPayload,
  AccountingSalesInvoicePayload,
  AccountingSalesReturnPayload,
  AccountingSupplierPayload,
  ConnectionTestResult,
  SyncResult,
} from "@/lib/integrations/accounting/types";
import { decryptSecret, encryptSecret } from "@/lib/integrations/accounting/crypto";
import { decideRemoteWrite, externalReference } from "@/lib/integrations/accounting/idempotency";
import { ZohoBooksClient } from "./client";
import {
  mapCustomerToZohoContact,
  mapItemToZohoItem,
  mapPurchaseReturnToZoho,
  mapPurchaseToZohoBill,
  mapSalesInvoiceToZoho,
  mapSalesReturnToZohoCreditNote,
  mapSupplierToZohoVendor,
  scoreContactMatch,
  scoreItemMatch,
} from "./mapper";
import { refreshZohoToken, revokeZohoToken } from "./oauth";
import type { ZohoContact, ZohoItem, ZohoOrganization } from "./types";

export type ZohoLinkStore = {
  getLink: (localType: string, localId: string) => Promise<{ remoteId: string; remoteType: string } | null>;
  upsertLink: (input: {
    localType: string;
    localId: string;
    remoteType: string;
    remoteId: string;
    remoteReference?: string | null;
  }) => Promise<void>;
  getTaxRemoteId: (localGstRate: number | null | undefined) => Promise<string | null>;
  getLocationRemoteId: (localLocationId: string | null | undefined) => Promise<string | null>;
  updateConnectionTokens: (patch: {
    access_token_ciphertext: string | null;
    access_token_expires_at: string | null;
    api_domain?: string | null;
    status?: AccountingConnection["status"];
    last_error_message?: string | null;
  }) => Promise<void>;
};

/**
 * Zoho Books connector — implements AccountingConnector.
 * Requires an existing connection row with organization selected.
 */
export class ZohoBooksConnector implements AccountingConnector {
  readonly provider = "zoho_books";
  private client = new ZohoBooksClient({
    onLog: (entry) => {
      if (process.env.NODE_ENV === "development") {
        console.info("[zoho]", {
          provider: "zoho_books",
          operation: entry.operation,
          status: entry.status,
          durationMs: entry.durationMs,
          ok: entry.ok,
          providerCode: entry.providerCode,
        });
      }
    },
  });

  constructor(
    private connection: AccountingConnection,
    private store: ZohoLinkStore,
  ) {}

  private requireOrg() {
    if (!this.connection.provider_organization_id || !this.connection.api_domain) {
      throw new AccountingError("Zoho organization not selected", { code: "org_missing", retryable: false });
    }
  }

  private async getValidAccessToken(): Promise<string> {
    this.requireOrg();
    const expiresAt = this.connection.access_token_expires_at
      ? Date.parse(this.connection.access_token_expires_at)
      : 0;
    const skewMs = 60_000;
    if (
      this.connection.access_token_ciphertext
      && expiresAt
      && Date.now() < expiresAt - skewMs
    ) {
      return decryptSecret(this.connection.access_token_ciphertext);
    }

    if (!this.connection.encrypted_refresh_token) {
      await this.store.updateConnectionTokens({
        access_token_ciphertext: null,
        access_token_expires_at: null,
        status: "reconnect_required",
        last_error_message: "Missing refresh token",
      });
      throw new AccountingError("Zoho reconnect required", { code: "reconnect_required", retryable: false, status: 401 });
    }

    try {
      const refreshToken = decryptSecret(this.connection.encrypted_refresh_token);
      const tokens = await refreshZohoToken({
        accountsServer: this.connection.accounts_server || "https://accounts.zoho.com",
        refreshToken,
      });
      const ciphertext = encryptSecret(tokens.access_token);
      const expires = new Date(Date.now() + (tokens.expires_in || 3600) * 1000).toISOString();
      this.connection.access_token_ciphertext = ciphertext;
      this.connection.access_token_expires_at = expires;
      if (tokens.api_domain) this.connection.api_domain = tokens.api_domain;
      await this.store.updateConnectionTokens({
        access_token_ciphertext: ciphertext,
        access_token_expires_at: expires,
        api_domain: tokens.api_domain || this.connection.api_domain,
        status: "connected",
        last_error_message: null,
      });
      return tokens.access_token;
    } catch (error) {
      await this.store.updateConnectionTokens({
        access_token_ciphertext: null,
        access_token_expires_at: null,
        status: "reconnect_required",
        last_error_message: error instanceof Error ? error.message : "Token refresh failed",
      });
      throw error;
    }
  }

  private async withAuthRetry<T>(fn: (accessToken: string) => Promise<T>): Promise<T> {
    const token = await this.getValidAccessToken();
    try {
      return await fn(token);
    } catch (error) {
      if (isAccountingError(error) && error.code === "auth_failed") {
        // Force refresh once
        this.connection.access_token_expires_at = null;
        const refreshed = await this.getValidAccessToken();
        return fn(refreshed);
      }
      throw error;
    }
  }

  async testConnection(): Promise<ConnectionTestResult> {
    try {
      this.requireOrg();
      const data = await this.withAuthRetry((accessToken) =>
        this.client.get<{ organizations?: ZohoOrganization[] }>({
          path: "/organizations",
          organizationId: this.connection.provider_organization_id!,
          accessToken,
          apiDomain: this.connection.api_domain!,
        }),
      );
      const org = (data.organizations || []).find((o) => o.organization_id === this.connection.provider_organization_id);
      return {
        ok: true,
        message: "Connected to Zoho Books",
        organization: org
          ? { id: org.organization_id, name: org.name, currency_code: org.currency_code || null }
          : {
              id: this.connection.provider_organization_id!,
              name: this.connection.provider_organization_name || "Organization",
            },
      };
    } catch (error) {
      return {
        ok: false,
        message: error instanceof Error ? error.message : "Connection test failed",
      };
    }
  }

  async listOrganizations(): Promise<AccountingOrganization[]> {
    const data = await this.withAuthRetry((accessToken) =>
      this.client.get<{ organizations?: ZohoOrganization[] }>({
        path: "/organizations",
        organizationId: this.connection.provider_organization_id || "0",
        accessToken,
        apiDomain: this.connection.api_domain || "https://www.zohoapis.com",
      }),
    );
    return (data.organizations || []).map((org) => ({
      id: org.organization_id,
      name: org.name,
      currency_code: org.currency_code || null,
    }));
  }

  private async findOrCreateContact(
    localType: "customer" | "supplier",
    payload: AccountingCustomerPayload | AccountingSupplierPayload,
    zohoBody: Record<string, unknown>,
  ): Promise<SyncResult> {
    const existing = await this.store.getLink(localType, payload.id);
    if (existing) {
      return { ok: true, status: "synced", remoteEntityId: existing.remoteId, remoteEntityType: existing.remoteType as SyncResult["remoteEntityType"] };
    }

    const search = await this.withAuthRetry(async (accessToken) => {
      const q = payload.gstin || payload.phone || payload.name;
      return this.client.get<{ contacts?: ZohoContact[] }>({
        path: "/contacts",
        organizationId: this.connection.provider_organization_id!,
        accessToken,
        apiDomain: this.connection.api_domain!,
        query: { contact_name: payload.name, search_text: q || undefined },
      });
    });

    const candidates = (search.contacts || [])
      .map((contact) => ({
        contact,
        ...scoreContactMatch(payload, contact),
      }))
      .filter((entry) => entry.score >= 40)
      .sort((a, b) => b.score - a.score);

    if (candidates.length > 1 && candidates[0].score === candidates[1].score) {
      return {
        ok: false,
        status: "requires_review",
        message: "Multiple Zoho contacts match — choose manually",
        requiresReview: true,
      };
    }

    if (candidates[0] && candidates[0].score >= 65) {
      const remoteType = localType === "customer" ? "contact_customer" : "contact_vendor";
      await this.store.upsertLink({
        localType,
        localId: payload.id,
        remoteType,
        remoteId: candidates[0].contact.contact_id,
      });
      return {
        ok: true,
        status: "synced",
        remoteEntityId: candidates[0].contact.contact_id,
        remoteEntityType: remoteType,
        message: `Matched existing Zoho contact (${candidates[0].reasons.join(", ")})`,
      };
    }

    const created = await this.withAuthRetry((accessToken) =>
      this.client.post<{ contact?: ZohoContact }>({
        path: "/contacts",
        organizationId: this.connection.provider_organization_id!,
        accessToken,
        apiDomain: this.connection.api_domain!,
        body: { JSONString: JSON.stringify(zohoBody) } as unknown as Record<string, unknown>,
      }).catch(async () =>
        // Some Zoho APIs accept body directly
        this.client.post<{ contact?: ZohoContact }>({
          path: "/contacts",
          organizationId: this.connection.provider_organization_id!,
          accessToken,
          apiDomain: this.connection.api_domain!,
          body: zohoBody,
        }),
      ),
    );

    const remoteId = created.contact?.contact_id;
    if (!remoteId) {
      return { ok: false, status: "failed", message: "Zoho did not return a contact_id" };
    }
    const remoteType = localType === "customer" ? "contact_customer" : "contact_vendor";
    await this.store.upsertLink({ localType, localId: payload.id, remoteType, remoteId });
    return { ok: true, status: "synced", remoteEntityId: remoteId, remoteEntityType: remoteType };
  }

  async syncCustomer(customer: AccountingCustomerPayload): Promise<SyncResult> {
    return this.findOrCreateContact("customer", customer, mapCustomerToZohoContact(customer));
  }

  async syncSupplier(supplier: AccountingSupplierPayload): Promise<SyncResult> {
    return this.findOrCreateContact("supplier", supplier, mapSupplierToZohoVendor(supplier));
  }

  async syncItem(item: AccountingItemPayload): Promise<SyncResult> {
    const existing = await this.store.getLink("item", item.id);
    if (existing) {
      return { ok: true, status: "synced", remoteEntityId: existing.remoteId, remoteEntityType: "item" };
    }

    const search = await this.withAuthRetry((accessToken) =>
      this.client.get<{ items?: ZohoItem[] }>({
        path: "/items",
        organizationId: this.connection.provider_organization_id!,
        accessToken,
        apiDomain: this.connection.api_domain!,
        query: { name: item.name, search_text: item.sku || item.name },
      }),
    );

    const candidates = (search.items || [])
      .map((remote) => ({ remote, ...scoreItemMatch(item, remote) }))
      .filter((entry) => entry.score >= 30)
      .sort((a, b) => b.score - a.score);

    if (candidates.length > 1 && candidates[0].score === candidates[1].score) {
      return { ok: false, status: "requires_review", message: "Multiple Zoho items match", requiresReview: true };
    }
    if (candidates[0] && candidates[0].score >= 80) {
      await this.store.upsertLink({
        localType: "item",
        localId: item.id,
        remoteType: "item",
        remoteId: candidates[0].remote.item_id,
      });
      return { ok: true, status: "synced", remoteEntityId: candidates[0].remote.item_id, remoteEntityType: "item" };
    }

    const created = await this.withAuthRetry((accessToken) =>
      this.client.post<{ item?: ZohoItem }>({
        path: "/items",
        organizationId: this.connection.provider_organization_id!,
        accessToken,
        apiDomain: this.connection.api_domain!,
        body: mapItemToZohoItem(item),
      }),
    );
    const remoteId = created.item?.item_id;
    if (!remoteId) return { ok: false, status: "failed", message: "Zoho did not return an item_id" };
    await this.store.upsertLink({ localType: "item", localId: item.id, remoteType: "item", remoteId });
    return { ok: true, status: "synced", remoteEntityId: remoteId, remoteEntityType: "item" };
  }

  private async resolveLineRemoteIds(lines: Array<{ itemId: string; gstRate?: number | null }>) {
    const result: Array<{ itemId: string; remoteId: string; taxId?: string | null }> = [];
    for (const line of lines) {
      const link = await this.store.getLink("item", line.itemId);
      if (!link) {
        throw new AccountingError(`Item ${line.itemId} is not linked to Zoho`, {
          code: "item_unlinked",
          retryable: false,
        });
      }
      const taxId = await this.store.getTaxRemoteId(line.gstRate);
      if (line.gstRate != null && line.gstRate > 0 && !taxId) {
        throw new AccountingError(`Tax mapping missing for GST ${line.gstRate}%`, {
          code: "tax_mapping_missing",
          retryable: false,
        });
      }
      result.push({ itemId: line.itemId, remoteId: link.remoteId, taxId });
    }
    return result;
  }

  private async lookupByReference(path: string, listKey: string, idKey: string, reference: string) {
    try {
      const data = await this.withAuthRetry((accessToken) =>
        this.client.get<Record<string, Array<Record<string, string>>>>({
          path,
          organizationId: this.connection.provider_organization_id!,
          accessToken,
          apiDomain: this.connection.api_domain!,
          query: { reference_number: reference },
        }),
      );
      const rows = data[listKey] || [];
      const exact = rows.find((row) => row.reference_number === reference);
      return { id: exact?.[idKey] || null, uncertain: false };
    } catch (error) {
      if (isAccountingError(error) && error.retryable) return { id: null, uncertain: true };
      throw error;
    }
  }

  async syncSalesInvoice(invoice: AccountingSalesInvoicePayload): Promise<SyncResult> {
    const existing = await this.store.getLink("sales_invoice", invoice.id);
    if (existing) {
      return {
        ok: true,
        status: "synced",
        remoteEntityId: existing.remoteId,
        remoteEntityType: "invoice",
        message: "Already synced",
      };
    }

    const customer = await this.store.getLink("customer", invoice.customerId);
    if (!customer) {
      return { ok: false, status: "requires_review", message: "Customer not linked", requiresReview: true };
    }

    let lineItemRemoteIds: Array<{ itemId: string; remoteId: string; taxId?: string | null }>;
    try {
      lineItemRemoteIds = await this.resolveLineRemoteIds(invoice.lines);
    } catch (error) {
      return {
        ok: false,
        status: "requires_review",
        message: error instanceof Error ? error.message : "Line mapping failed",
        requiresReview: true,
      };
    }

    const reference = externalReference("sale", invoice.id);
    const lookup = await this.lookupByReference("/invoices", "invoices", "invoice_id", reference);
    const decision = decideRemoteWrite({ lookedUpRemoteId: lookup.id, lookupUncertain: lookup.uncertain });
    if (decision === "defer") {
      return {
        ok: false,
        status: "failed",
        message: "Invoice acknowledgement is uncertain. The next attempt looks up the existing Zoho invoice before creating another.",
      };
    }
    if (decision === "reuse" && lookup.id) {
      await this.store.upsertLink({
        localType: "sales_invoice",
        localId: invoice.id,
        remoteType: "invoice",
        remoteId: lookup.id,
        remoteReference: reference,
      });
      return { ok: true, status: "synced", remoteEntityId: lookup.id, remoteEntityType: "invoice", message: "Matched existing Zoho invoice" };
    }

    const locationRemoteId = await this.store.getLocationRemoteId(invoice.locationId);
    const body = mapSalesInvoiceToZoho({
      invoice,
      customerRemoteId: customer.remoteId,
      lineItemRemoteIds,
      locationRemoteId,
    });

    const created = await this.withAuthRetry((accessToken) =>
      this.client.post<{ invoice?: { invoice_id: string } }>({
        path: "/invoices",
        organizationId: this.connection.provider_organization_id!,
        accessToken,
        apiDomain: this.connection.api_domain!,
        body,
      }),
    );
    const remoteId = created.invoice?.invoice_id;
    if (!remoteId) return { ok: false, status: "failed", message: "Zoho did not return invoice_id" };
    await this.store.upsertLink({
      localType: "sales_invoice",
      localId: invoice.id,
      remoteType: "invoice",
      remoteId,
      remoteReference: reference,
    });
    return { ok: true, status: "synced", remoteEntityId: remoteId, remoteEntityType: "invoice" };
  }

  async syncPurchaseEntry(purchase: AccountingPurchasePayload): Promise<SyncResult> {
    const existing = await this.store.getLink("purchase_entry", purchase.id);
    if (existing) {
      return { ok: true, status: "synced", remoteEntityId: existing.remoteId, remoteEntityType: "bill", message: "Already synced" };
    }
    const vendor = await this.store.getLink("supplier", purchase.supplierId);
    if (!vendor) {
      return { ok: false, status: "requires_review", message: "Supplier not linked", requiresReview: true };
    }
    let lineItemRemoteIds: Array<{ itemId: string; remoteId: string; taxId?: string | null }>;
    try {
      lineItemRemoteIds = await this.resolveLineRemoteIds(purchase.lines);
    } catch (error) {
      return {
        ok: false,
        status: "requires_review",
        message: error instanceof Error ? error.message : "Line mapping failed",
        requiresReview: true,
      };
    }
    const reference = externalReference("purchase", purchase.id);
    const lookup = await this.lookupByReference("/bills", "bills", "bill_id", reference);
    const decision = decideRemoteWrite({ lookedUpRemoteId: lookup.id, lookupUncertain: lookup.uncertain });
    if (decision === "defer") {
      return {
        ok: false,
        status: "failed",
        message: "Bill acknowledgement is uncertain. The next attempt looks up the existing Zoho bill before creating another.",
      };
    }
    if (decision === "reuse" && lookup.id) {
      await this.store.upsertLink({
        localType: "purchase_entry",
        localId: purchase.id,
        remoteType: "bill",
        remoteId: lookup.id,
        remoteReference: reference,
      });
      return { ok: true, status: "synced", remoteEntityId: lookup.id, remoteEntityType: "bill", message: "Matched existing Zoho bill" };
    }

    const body = mapPurchaseToZohoBill({
      purchase,
      vendorRemoteId: vendor.remoteId,
      lineItemRemoteIds,
    });
    const created = await this.withAuthRetry((accessToken) =>
      this.client.post<{ bill?: { bill_id: string } }>({
        path: "/bills",
        organizationId: this.connection.provider_organization_id!,
        accessToken,
        apiDomain: this.connection.api_domain!,
        body,
      }),
    );
    const remoteId = created.bill?.bill_id;
    if (!remoteId) return { ok: false, status: "failed", message: "Zoho did not return bill_id" };
    await this.store.upsertLink({
      localType: "purchase_entry",
      localId: purchase.id,
      remoteType: "bill",
      remoteId,
      remoteReference: reference,
    });
    return { ok: true, status: "synced", remoteEntityId: remoteId, remoteEntityType: "bill" };
  }

  async syncSalesReturn(ret: AccountingSalesReturnPayload): Promise<SyncResult> {
    const existing = await this.store.getLink("sales_return", ret.id);
    if (existing) {
      return { ok: true, status: "synced", remoteEntityId: existing.remoteId, remoteEntityType: "credit_note" };
    }
    const customer = await this.store.getLink("customer", ret.customerId);
    if (!customer) {
      return { ok: false, status: "requires_review", message: "Customer not linked", requiresReview: true };
    }
    let lineItemRemoteIds: Array<{ itemId: string; remoteId: string; taxId?: string | null }>;
    try {
      lineItemRemoteIds = await this.resolveLineRemoteIds(ret.lines);
    } catch (error) {
      return {
        ok: false,
        status: "requires_review",
        message: error instanceof Error ? error.message : "Line mapping failed",
        requiresReview: true,
      };
    }
    const invoiceLink = ret.originalSalesInvoiceId
      ? await this.store.getLink("sales_invoice", ret.originalSalesInvoiceId)
      : null;
    const body = mapSalesReturnToZohoCreditNote({
      ret,
      customerRemoteId: customer.remoteId,
      invoiceRemoteId: invoiceLink?.remoteId,
      lineItemRemoteIds,
    });
    const created = await this.withAuthRetry((accessToken) =>
      this.client.post<{ creditnote?: { creditnote_id: string } }>({
        path: "/creditnotes",
        organizationId: this.connection.provider_organization_id!,
        accessToken,
        apiDomain: this.connection.api_domain!,
        body,
      }),
    );
    const remoteId = created.creditnote?.creditnote_id;
    if (!remoteId) return { ok: false, status: "failed", message: "Zoho did not return creditnote_id" };
    await this.store.upsertLink({
      localType: "sales_return",
      localId: ret.id,
      remoteType: "credit_note",
      remoteId,
      remoteReference: `SATVASEEKR-SR-${ret.id}`,
    });
    return { ok: true, status: "synced", remoteEntityId: remoteId, remoteEntityType: "credit_note" };
  }

  async syncPurchaseReturn(ret: AccountingPurchaseReturnPayload): Promise<SyncResult> {
    const existing = await this.store.getLink("purchase_return", ret.id);
    if (existing) {
      return { ok: true, status: "synced", remoteEntityId: existing.remoteId, remoteEntityType: "purchase_return" };
    }
    const vendor = await this.store.getLink("supplier", ret.supplierId);
    if (!vendor) {
      return { ok: false, status: "requires_review", message: "Supplier not linked", requiresReview: true };
    }
    let lineItemRemoteIds: Array<{ itemId: string; remoteId: string; taxId?: string | null }>;
    try {
      lineItemRemoteIds = await this.resolveLineRemoteIds(ret.lines);
    } catch (error) {
      return {
        ok: false,
        status: "requires_review",
        message: error instanceof Error ? error.message : "Line mapping failed",
        requiresReview: true,
      };
    }
    const billLink = ret.originalPurchaseId
      ? await this.store.getLink("purchase_entry", ret.originalPurchaseId)
      : null;
    const body = mapPurchaseReturnToZoho({
      ret,
      vendorRemoteId: vendor.remoteId,
      billRemoteId: billLink?.remoteId,
      lineItemRemoteIds,
    });
    const created = await this.withAuthRetry((accessToken) =>
      this.client.post<{ purchasereturn?: { purchasereturn_id: string }; purchase_return?: { purchase_return_id: string } }>({
        path: "/purchasereturns",
        organizationId: this.connection.provider_organization_id!,
        accessToken,
        apiDomain: this.connection.api_domain!,
        body,
      }),
    );
    const remoteId = created.purchasereturn?.purchasereturn_id || created.purchase_return?.purchase_return_id;
    if (!remoteId) return { ok: false, status: "failed", message: "Zoho did not return purchase return id" };
    await this.store.upsertLink({
      localType: "purchase_return",
      localId: ret.id,
      remoteType: "purchase_return",
      remoteId,
      remoteReference: `SATVASEEKR-PR-${ret.id}`,
    });
    // Vendor credit is intentionally NOT created unless createVendorCredit is true (separate path later).
    if (ret.createVendorCredit) {
      return {
        ok: true,
        status: "requires_review",
        remoteEntityId: remoteId,
        remoteEntityType: "purchase_return",
        message: "Physical return synced; vendor credit requires separate accounting confirmation",
        requiresReview: true,
      };
    }
    return { ok: true, status: "synced", remoteEntityId: remoteId, remoteEntityType: "purchase_return" };
  }

  async disconnect(): Promise<void> {
    if (this.connection.encrypted_refresh_token && this.connection.accounts_server) {
      try {
        const refreshToken = decryptSecret(this.connection.encrypted_refresh_token);
        await revokeZohoToken({
          accountsServer: this.connection.accounts_server,
          refreshToken,
        });
      } catch {
        // local disconnect still proceeds
      }
    }
  }
}
