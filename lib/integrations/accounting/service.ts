/**
 * AccountingService — the only surface Satvaseekr business logic should call.
 * Never import Zoho clients from forms or worker OS.
 */

import { encryptSecret, isTokenEncryptionConfigured } from "./crypto";
import { AccountingError } from "./errors";
import { eventTypeForEntity, isAccountingV1Entity } from "./mappings";
import {
  countSyncEventsByStatus,
  enqueueSyncEvent,
  getAccountingConnection,
  listRecentSyncEvents,
  releaseAwaitingEvents,
  updateAccountingConnection,
  upsertAccountingConnection,
} from "./repository";
import { createConnectorForConnection, processAccountingOutbox } from "./sync-engine";
import type {
  AccountingConnection,
  AccountingEventType,
  AccountingLocalEntityType,
  AccountingOrganization,
} from "./types";
import { zohoBooksConfigured } from "./providers/zoho-books/config";
import {
  beginZohoOAuth,
  exchangeZohoCode,
  validateZohoOAuthCallback,
} from "./providers/zoho-books/oauth";
import { ZohoBooksClient } from "./providers/zoho-books/client";
import { decryptSecret } from "./crypto";
import type { ZohoOrganization } from "./providers/zoho-books/types";

export type AccountingIntegrationStatus = {
  provider: "zoho_books";
  configured: boolean;
  connection: null | {
    id: string;
    status: AccountingConnection["status"];
    organizationId: string | null;
    organizationName: string | null;
    lastSuccessfulSyncAt: string | null;
    lastErrorMessage: string | null;
    pending: number;
    failed: number;
    requiresReview: number;
  };
};

export class AccountingService {
  static isZohoConfigured() {
    return zohoBooksConfigured() && isTokenEncryptionConfigured();
  }

  static async getStatus(businessId: string): Promise<AccountingIntegrationStatus> {
    const configured = this.isZohoConfigured();
    const connection = await getAccountingConnection(businessId, "zoho_books");
    if (!connection) {
      return { provider: "zoho_books", configured, connection: null };
    }
    const counts = await countSyncEventsByStatus(businessId, connection.id);
    return {
      provider: "zoho_books",
      configured,
      connection: {
        id: connection.id,
        status: connection.status,
        organizationId: connection.provider_organization_id,
        organizationName: connection.provider_organization_name,
        lastSuccessfulSyncAt: connection.last_successful_sync_at,
        lastErrorMessage: connection.last_error_message,
        pending: counts.pending,
        failed: counts.failed,
        requiresReview: counts.requires_review,
      },
    };
  }

  static async startZohoConnect(businessId: string) {
    if (!this.isZohoConfigured()) {
      throw new AccountingError("Zoho Books is not configured", { code: "not_configured", status: 503 });
    }
    return beginZohoOAuth({ businessId });
  }

  static async completeZohoOAuth(input: {
    code: string | null;
    state: string | null;
    connectedBy: string;
  }) {
    if (!input.code) {
      throw new AccountingError("Missing authorization code", { code: "oauth_code_missing", status: 400 });
    }
    const { businessId, accountsServer } = await validateZohoOAuthCallback({ state: input.state });
    const tokens = await exchangeZohoCode({ code: input.code, accountsServer });
    if (!tokens.refresh_token) {
      throw new AccountingError("Zoho did not return a refresh token. Reconnect with consent/prompt.", {
        code: "oauth_refresh_missing",
        status: 400,
      });
    }

    const encryptedRefresh = encryptSecret(tokens.refresh_token);
    const accessCipher = encryptSecret(tokens.access_token);
    const expiresAt = new Date(Date.now() + (tokens.expires_in || 3600) * 1000).toISOString();

    const connection = await upsertAccountingConnection({
      business_id: businessId,
      provider: "zoho_books",
      status: "connected",
      api_domain: tokens.api_domain || null,
      accounts_server: accountsServer,
      data_center: tokens.api_domain || null,
      encrypted_refresh_token: encryptedRefresh,
      access_token_ciphertext: accessCipher,
      access_token_expires_at: expiresAt,
      granted_scopes: tokens.scope ? tokens.scope.split(" ") : null,
      connected_by: input.connectedBy,
      connected_at: new Date().toISOString(),
      last_error_message: null,
      last_error_at: null,
      // organization selected in a follow-up step
      provider_organization_id: null,
      provider_organization_name: null,
    });

    return { businessId, connection };
  }

  static async listZohoOrganizations(businessId: string): Promise<AccountingOrganization[]> {
    const connection = await getAccountingConnection(businessId, "zoho_books");
    if (!connection?.encrypted_refresh_token || !connection.api_domain) {
      throw new AccountingError("Zoho connection incomplete", { code: "not_connected", status: 400 });
    }
    // Temporary connector without org — use client directly with token
    const accessToken = connection.access_token_ciphertext
      ? decryptSecret(connection.access_token_ciphertext)
      : null;
    if (!accessToken) {
      throw new AccountingError("Access token unavailable — reconnect Zoho", { code: "reconnect_required", status: 401 });
    }
    const client = new ZohoBooksClient();
    const data = await client.get<{ organizations?: ZohoOrganization[] }>({
      path: "/organizations",
      accessToken,
      apiDomain: connection.api_domain,
    });
    return (data.organizations || []).map((org) => ({
      id: org.organization_id,
      name: org.name,
      currency_code: org.currency_code || null,
    }));
  }

  static async selectZohoOrganization(input: {
    businessId: string;
    organizationId: string;
    organizationName?: string | null;
  }) {
    const connection = await getAccountingConnection(input.businessId, "zoho_books");
    if (!connection) throw new AccountingError("Not connected", { code: "not_connected", status: 400 });

    const orgs = await this.listZohoOrganizations(input.businessId);
    const match = orgs.find((org) => org.id === input.organizationId);
    if (!match) {
      throw new AccountingError("Organization does not belong to this Zoho account", {
        code: "org_unauthorized",
        status: 403,
      });
    }

    const updated = await updateAccountingConnection(connection.id, {
      provider_organization_id: match.id,
      provider_organization_name: input.organizationName || match.name,
      status: "connected",
      last_error_message: null,
    });

    const connector = createConnectorForConnection(updated!);
    const test = await connector!.testConnection();
    if (!test.ok) {
      await updateAccountingConnection(connection.id, {
        status: "error",
        last_error_message: test.message,
        last_error_at: new Date().toISOString(),
      });
    } else {
      await releaseAwaitingEvents(input.businessId, connection.id);
    }
    return { connection: updated, test };
  }

  static async testConnection(businessId: string) {
    const connection = await getAccountingConnection(businessId, "zoho_books");
    if (!connection) throw new AccountingError("Not connected", { code: "not_connected", status: 400 });
    const connector = createConnectorForConnection(connection);
    if (!connector) throw new AccountingError("Unknown provider", { code: "unknown_provider", status: 400 });
    const result = await connector.testConnection();
    await updateAccountingConnection(connection.id, {
      status: result.ok ? "connected" : "error",
      last_error_message: result.ok ? null : result.message,
      last_error_at: result.ok ? null : new Date().toISOString(),
      last_successful_sync_at: result.ok ? new Date().toISOString() : connection.last_successful_sync_at,
    });
    return result;
  }

  static async disconnect(businessId: string) {
    const connection = await getAccountingConnection(businessId, "zoho_books");
    if (!connection) return;
    const connector = createConnectorForConnection(connection);
    await connector?.disconnect();
    await updateAccountingConnection(connection.id, {
      status: "disconnected",
      encrypted_refresh_token: null,
      access_token_ciphertext: null,
      access_token_expires_at: null,
      provider_organization_id: null,
      provider_organization_name: null,
      last_error_message: null,
    });
  }

  /**
   * Enqueue an accounting sync event after a successful Satvaseekr operational write.
   * Never throws to the caller — accounting must not break floor operations.
   */
  static async enqueueAfterOperationalSuccess(input: {
    businessId: string;
    entityType: AccountingLocalEntityType | string;
    entityId: string;
    eventType?: AccountingEventType;
    payloadSnapshot?: Record<string, unknown> | null;
  }): Promise<{ enqueued: boolean; eventId?: string }> {
    try {
      if (!isAccountingV1Entity(input.entityType)) {
        return { enqueued: false };
      }
      const connection = await getAccountingConnection(input.businessId, "zoho_books");
      const ready = Boolean(
        connection && connection.status === "connected" && connection.provider_organization_id,
      );
      const event = await enqueueSyncEvent({
        business_id: input.businessId,
        connection_id: ready ? connection!.id : null,
        event_type: input.eventType || eventTypeForEntity(input.entityType),
        entity_type: input.entityType,
        entity_id: input.entityId,
        status: ready ? "pending" : "awaiting_connection",
        payload_snapshot: input.payloadSnapshot ?? null,
        metadata: { origin: "enqueue" },
      });
      return { enqueued: true, eventId: event.id };
    } catch (error) {
      console.error("[accounting] enqueue failed (operational transaction unaffected)", {
        entityType: input.entityType,
        entityId: input.entityId,
        message: error instanceof Error ? error.message : "unknown",
      });
      return { enqueued: false };
    }
  }

  static async processOutbox(limit = 10) {
    return processAccountingOutbox(limit);
  }

  static async listIssues(businessId: string) {
    const events = await listRecentSyncEvents(businessId, 50);
    return events.filter((e) =>
      e.status === "failed" || e.status === "requires_review" || e.status === "dead_letter" || e.status === "awaiting_connection",
    );
  }

  /** Safe public view of a connection — never includes tokens. */
  static sanitizeConnection(connection: AccountingConnection) {
    return {
      id: connection.id,
      provider: connection.provider,
      status: connection.status,
      organizationId: connection.provider_organization_id,
      organizationName: connection.provider_organization_name,
      apiDomain: connection.api_domain,
      dataCenter: connection.data_center,
      connectedAt: connection.connected_at,
      lastSuccessfulSyncAt: connection.last_successful_sync_at,
      lastErrorMessage: connection.last_error_message,
    };
  }
}
