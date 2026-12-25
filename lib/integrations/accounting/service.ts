/**
 * AccountingService — the only surface Satvaseekr business logic should call.
 * Never import Zoho clients from forms or worker OS.
 */

import { createSupabaseAdminClient, hasSupabaseAdminClient } from "@/lib/supabase/admin";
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
import { zohoBooksConfigured, zohoRegion, assertZohoRegionPair } from "./providers/zoho-books/config";
import { splitScopes, writeScopes, zohoWritesUnlocked } from "./providers/zoho-books/write-lock";
import {
  beginZohoOAuth,
  exchangeZohoCode,
  revokeZohoToken,
  validateZohoOAuthCallback,
} from "./providers/zoho-books/oauth";
import { ZohoBooksClient } from "./providers/zoho-books/client";
import { decryptSecret } from "./crypto";
import type { ZohoOrganization } from "./providers/zoho-books/types";

export type AccountingIntegrationStatus = {
  provider: "zoho_books";
  configured: boolean;
  /** True while the server-wide lock stops every write to Zoho. */
  writesLocked: boolean;
  connection: null | {
    id: string;
    status: AccountingConnection["status"];
    organizationId: string | null;
    organizationName: string | null;
    dataCenter: string | null;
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
      return { provider: "zoho_books", configured, writesLocked: !zohoWritesUnlocked(), connection: null };
    }
    const counts = await countSyncEventsByStatus(businessId, connection.id);
    return {
      provider: "zoho_books",
      configured,
      writesLocked: !zohoWritesUnlocked(),
      connection: {
        id: connection.id,
        status: connection.status,
        organizationId: connection.provider_organization_id,
        organizationName: connection.provider_organization_name,
        dataCenter: connection.data_center,
        lastSuccessfulSyncAt: connection.last_successful_sync_at,
        lastErrorMessage: connection.last_error_message,
        pending: counts.pending,
        failed: counts.failed,
        requiresReview: counts.requires_review,
      },
    };
  }

  static async startZohoConnect(businessId: string, userId: string, region = "us") {
    if (!this.isZohoConfigured()) {
      throw new AccountingError("Zoho Books is not configured", { code: "not_configured", status: 503 });
    }
    return beginZohoOAuth({ businessId, userId, accountsServer:zohoRegion(region).accounts });
  }

  static async completeZohoOAuth(input: {
    code: string | null;
    state: string | null;
    connectedBy: string;
    businessId: string;
    accountsServer?: string | null;
  }) {
    if (!input.code) {
      throw new AccountingError("Missing authorization code", { code: "oauth_code_missing", status: 400 });
    }
    const { businessId, accountsServer } = await validateZohoOAuthCallback({ state: input.state, businessId:input.businessId,userId:input.connectedBy,accountsServer:input.accountsServer });
    const tokens = await exchangeZohoCode({ code: input.code, accountsServer });
    if (!tokens.refresh_token) {
      throw new AccountingError("Zoho did not return a refresh token. Reconnect with consent/prompt.", {
        code: "oauth_refresh_missing",
        status: 400,
      });
    }

    const granted = splitScopes(tokens.scope);
    if (!zohoWritesUnlocked() && writeScopes(granted).length) {
      await revokeZohoToken({ accountsServer, refreshToken: tokens.refresh_token });
      throw new AccountingError("Zoho granted more than read access, so nothing was connected", { code: "extra_permissions", status: 403 });
    }
    assertZohoRegionPair(accountsServer,tokens.api_domain || "");
    const previous=await getAccountingConnection(businessId,"zoho_books");
    if(previous?.provider_organization_id && previous.api_domain!==tokens.api_domain) throw new AccountingError("Reconnect to the original Zoho data center",{code:"organization_scope_changed",status:409});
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
      granted_scopes: granted.length ? granted : null,
      connected_by: input.connectedBy,
      connected_at: new Date().toISOString(),
      last_error_message: null,
      last_error_at: null,
      // Organization selection has its own transaction. Token rotation must preserve it.
    });

    return { businessId, connection };
  }

  static async listZohoOrganizations(businessId: string): Promise<AccountingOrganization[]> {
    const connection = await getAccountingConnection(businessId, "zoho_books");
    if (!connection?.encrypted_refresh_token || !connection.api_domain) {
      throw new AccountingError("Zoho connection incomplete", { code: "not_connected", status: 400 });
    }
    const { zohoAccessToken } = await import("./providers/zoho-books/session");
    const accessToken = await zohoAccessToken(connection);
    if (!accessToken) {
      throw new AccountingError("Access token unavailable — reconnect Zoho", { code: "reconnect_required", status: 401 });
    }
    const client = new ZohoBooksClient();
    const organizations:AccountingOrganization[]=[];
    const seen=new Set<string>();
    for(let page=1;page<=1000;page++) {
      const data=await client.get<{organizations?:ZohoOrganization[];page_context?:{has_more_page?:boolean}}>({
        path:"/organizations",accessToken,apiDomain:connection.api_domain,query:{page,per_page:200}
      });
      if(!Array.isArray(data.organizations) || (data.organizations.length >=200 && typeof data.page_context?.has_more_page!=="boolean"))
        throw new AccountingError("Incomplete Zoho organization list",{code:"incomplete_organization_list",status:409});
      for(const org of data.organizations){
        if(!org.organization_id || !org.name || seen.has(org.organization_id))
          throw new AccountingError("Organization list changed. Refresh the available books.",{code:"organization_list_changed",status:409});
        seen.add(org.organization_id);
        organizations.push({id:org.organization_id,name:org.name,currency_code:org.currency_code||null});
      }
      if(data.page_context?.has_more_page!==true)return organizations;
    }
    throw new AccountingError("The organization list exceeds the supported review limit.",{code:"organization_page_limit",status:409});
  }

  static async selectZohoOrganization(input: {
    businessId: string;
    organizationId: string;
    organizationName?: string | null;
  }) {
    const connection = await getAccountingConnection(input.businessId, "zoho_books");
    if (!connection) throw new AccountingError("Not connected", { code: "not_connected", status: 400 });

    if(connection.provider_organization_id && connection.provider_organization_id !== input.organizationId) throw new AccountingError("This connection is bound to its original organization. Use a separate Threadflo business for another set of books.",{code:"org_change_blocked",status:409});
    const expected = { business_id: connection.business_id, provider_organization_id: connection.provider_organization_id, connected_at: connection.connected_at, status: connection.status };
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
      provider_organization_name: match.name,
      status: "connected",
      last_error_message: null,
    }, expected);
    if (!updated) throw new AccountingError("The connection changed. Review the original organization again.",{code:"organization_scope_changed",status:409});

    const connector = createConnectorForConnection(updated);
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
      // Hosted writes are captured transactionally by 081. Do not feed the
      // deprecated client-side queue, even while automation is paused.
      if(process.env.ACCOUNTING_USE_MEMORY!=="1") return {enqueued:false};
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

  static async processOutbox(limit = 10, businessId?: string) {
    if(businessId && hasSupabaseAdminClient() && process.env.ACCOUNTING_USE_MEMORY!=="1") {
      const modern=await createSupabaseAdminClient().from("bridge_cloud_settings").select("connection_id").eq("business_id",businessId).maybeSingle();
      if(modern.data) {const {runCloudAccounting}=await import("@/lib/bridge/zoho/worker");return runCloudAccounting(limit,businessId);}
      if(modern.error && !["42P01","PGRST205"].includes(modern.error.code))throw modern.error;
    }
    if(process.env.ACCOUNTING_USE_MEMORY!=="1") throw new AccountingError("Complete Zoho Books setup in Threadflo Bridge before posting",{code:"bridge_setup_required",status:409});
    return processAccountingOutbox(limit, businessId);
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
