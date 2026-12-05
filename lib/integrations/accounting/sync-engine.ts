import type { AccountingConnector } from "./connector";
import { isAccountingError } from "./errors";
import { ACCOUNTING_MAX_ATTEMPTS, isFinancialPosting } from "./idempotency";
import { gstLocalKey, nextAttemptAt } from "./mappings";
import {
  completeSyncEvent,
  claimPendingSyncEvents,
  getAccountingConnection,
  getEntityLink,
  getFieldMapping,
  updateAccountingConnection,
  upsertEntityLink,
} from "./repository";
import type {
  AccountingConnection,
  AccountingCustomerPayload,
  AccountingItemPayload,
  AccountingLocalEntityType,
  AccountingPurchasePayload,
  AccountingPurchaseReturnPayload,
  AccountingSalesInvoicePayload,
  AccountingSalesReturnPayload,
  AccountingSupplierPayload,
  AccountingSyncEvent,
} from "./types";
import { ZohoBooksConnector, type ZohoLinkStore } from "./providers/zoho-books/connector";
import { TallyPrimeConnector } from "./providers/tally-prime/connector";

function createZohoLinkStore(connection: AccountingConnection): ZohoLinkStore {
  return {
    getLink: async (localType, localId) => {
      const link = await getEntityLink(connection.id, localType as AccountingLocalEntityType, localId);
      if (!link) return null;
      return { remoteId: link.remote_entity_id, remoteType: link.remote_entity_type };
    },
    upsertLink: async (input) => {
      await upsertEntityLink({
        business_id: connection.business_id,
        connection_id: connection.id,
        local_entity_type: input.localType as AccountingLocalEntityType,
        local_entity_id: input.localId,
        remote_entity_type: input.remoteType as never,
        remote_entity_id: input.remoteId,
        remote_reference: input.remoteReference,
      });
    },
    getTaxRemoteId: async (localGstRate) => {
      if (localGstRate == null) return null;
      const mapping = await getFieldMapping(connection.id, "tax", gstLocalKey(localGstRate));
      return mapping?.remote_id || null;
    },
    getLocationRemoteId: async (localLocationId) => {
      if (!localLocationId) return null;
      const mapping = await getFieldMapping(connection.id, "location", localLocationId);
      return mapping?.remote_id || null;
    },
    updateConnectionTokens: async (patch) => {
      await updateAccountingConnection(connection.id, {
        access_token_ciphertext: patch.access_token_ciphertext,
        access_token_expires_at: patch.access_token_expires_at,
        api_domain: patch.api_domain ?? undefined,
        status: patch.status,
        last_error_message: patch.last_error_message ?? undefined,
        last_error_at: patch.last_error_message ? new Date().toISOString() : undefined,
      });
      Object.assign(connection, patch);
    },
  };
}

export function createConnectorForConnection(connection: AccountingConnection): AccountingConnector | null {
  if (connection.provider === "zoho_books") {
    return new ZohoBooksConnector(connection, createZohoLinkStore(connection));
  }
  if (connection.provider === "tally_prime") {
    return new TallyPrimeConnector(Boolean(connection.provider_organization_id));
  }
  return null;
}

function payloadAsCustomer(snapshot: Record<string, unknown> | null): AccountingCustomerPayload | null {
  if (!snapshot?.id || !snapshot?.name) return null;
  return snapshot as unknown as AccountingCustomerPayload;
}

async function processEvent(event: AccountingSyncEvent, connector: AccountingConnector) {
  const snapshot = event.payload_snapshot;
  switch (event.event_type) {
    case "CUSTOMER_UPSERT": {
      const payload = payloadAsCustomer(snapshot);
      if (!payload) throw new Error("Missing customer payload");
      return connector.syncCustomer(payload);
    }
    case "SUPPLIER_UPSERT": {
      const payload = snapshot as unknown as AccountingSupplierPayload;
      if (!payload?.id || !payload?.name) throw new Error("Missing supplier payload");
      return connector.syncSupplier(payload);
    }
    case "ITEM_UPSERT": {
      const payload = snapshot as unknown as AccountingItemPayload;
      if (!payload?.id || !payload?.name) throw new Error("Missing item payload");
      return connector.syncItem(payload);
    }
    case "SALES_INVOICE_POST": {
      const payload = snapshot as unknown as AccountingSalesInvoicePayload;
      if (!payload?.id || !payload?.customerId) throw new Error("Missing sales invoice payload");
      // Dependencies first
      if (payload.customerId && snapshot?.customer) {
        await connector.syncCustomer(snapshot.customer as AccountingCustomerPayload);
      }
      for (const line of payload.lines || []) {
        const itemPayload = (snapshot?.items as Record<string, AccountingItemPayload> | undefined)?.[line.itemId];
        if (itemPayload) await connector.syncItem(itemPayload);
      }
      return connector.syncSalesInvoice(payload);
    }
    case "PURCHASE_BILL_POST": {
      const payload = snapshot as unknown as AccountingPurchasePayload;
      if (!payload?.id || !payload?.supplierId) throw new Error("Missing purchase payload");
      if (snapshot?.supplier) await connector.syncSupplier(snapshot.supplier as AccountingSupplierPayload);
      for (const line of payload.lines || []) {
        const itemPayload = (snapshot?.items as Record<string, AccountingItemPayload> | undefined)?.[line.itemId];
        if (itemPayload) await connector.syncItem(itemPayload);
      }
      return connector.syncPurchaseEntry(payload);
    }
    case "SALES_RETURN_POST": {
      const payload = snapshot as unknown as AccountingSalesReturnPayload;
      if (!payload?.id) throw new Error("Missing sales return payload");
      return connector.syncSalesReturn(payload);
    }
    case "PURCHASE_RETURN_POST": {
      const payload = snapshot as unknown as AccountingPurchaseReturnPayload;
      if (!payload?.id) throw new Error("Missing purchase return payload");
      return connector.syncPurchaseReturn(payload);
    }
    default:
      throw new Error(`Unsupported event type ${event.event_type}`);
  }
}

/**
 * Process pending accounting outbox events.
 * Never throws to the caller for individual event failures — updates event status instead.
 */
export async function processAccountingOutbox(limit = 10, businessId?: string): Promise<{ processed: number; synced: number; failed: number }> {
  const events = await claimPendingSyncEvents(limit, businessId);
  let synced = 0;
  let failed = 0;

  for (const event of events) {
    const started = Date.now();
    const finish = async (outcome: Parameters<typeof completeSyncEvent>[1], maxAttempts = 1) => {
      // Retry only the same fenced database operation after a connector returns an outcome.
      for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
        try {
          return await completeSyncEvent(event, outcome);
        } catch {
          // The original claim stays fenced if the acknowledgement was lost.
        }
      }
      // Stale-attempt recovery will hold financial writes for review.
      console.error("[accounting-sync] Could not persist attempt", {
        sync_event_id: event.id, attempt: event.attempt_count, result: outcome.status,
      });
      return false;
    };
    try {
      if (!event.connection_id) {
        if (await finish({ status: "failed", last_error: "No accounting connection" })) failed += 1;
        continue;
      }
      const connection = await getAccountingConnection(event.business_id);
      if (!connection || connection.id !== event.connection_id || connection.status !== "connected") {
        if (await finish({
          status: "failed",
          last_error: "Accounting connection not ready",
          next_attempt_at: nextAttemptAt(event.attempt_count),
        })) failed += 1;
        continue;
      }
      const connector = createConnectorForConnection(connection);
      if (!connector) {
        if (await finish({ status: "failed", last_error: "Unknown provider" })) failed += 1;
        continue;
      }

      const result = await processEvent(event, connector);
      const completed = await finish({
        status: result.status,
        remote_entity_id: result.remoteEntityId,
        last_error: result.ok ? null : result.message || null,
        uncertain: result.uncertain,
        next_attempt_at: result.ok || result.status === "requires_review"
          ? undefined
          : nextAttemptAt(event.attempt_count),
      }, 2);
      if (!completed) continue;

      if (result.ok && result.status === "synced") {
        synced += 1;
        await updateAccountingConnection(connection.id, {
          last_successful_sync_at: new Date().toISOString(),
          last_error_message: null,
        });
      } else if (result.status === "failed") {
        failed += 1;
      }

      console.info("[accounting-sync]", {
        provider: connection.provider,
        business_id: event.business_id,
        sync_event_id: event.id,
        entity_type: event.entity_type,
        entity_id: event.entity_id,
        attempt: event.attempt_count,
        result: result.status,
        duration_ms: Date.now() - started,
      });
    } catch (error) {
      const providerError = isAccountingError(error) ? error : null;
      const financial = isFinancialPosting(event.event_type);
      const retryable = providerError?.retryable ?? true;
      const uncertain = providerError
        ? ["write_uncertain", "network_error", "provider_5xx"].includes(providerError.code)
        : financial;
      const message = uncertain
        ? `${error instanceof Error ? error.message : "Sync failed"}. Remote success is uncertain; reconcile before creating another document.`
        : error instanceof Error ? error.message : "Sync failed";
      const exhausted = event.attempt_count >= ACCOUNTING_MAX_ATTEMPTS;
      const needsReview = (uncertain && financial) || providerError?.code === "tax_mapping_missing" || !retryable;
      const status = needsReview
        ? "requires_review"
        : exhausted
          ? "dead_letter"
          : "failed";
      const completed = await finish({
        status,
        last_error: message,
        uncertain,
        next_attempt_at: status === "failed" ? nextAttemptAt(event.attempt_count) : undefined,
      });
      if (!completed) continue;
      failed += 1;
      console.info("[accounting-sync]", {
        business_id: event.business_id,
        sync_event_id: event.id,
        attempt: event.attempt_count,
        result: "error",
        error: message,
        duration_ms: Date.now() - started,
      });
    }
  }

  return { processed: events.length, synced, failed };
}
