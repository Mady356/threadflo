/**
 * Hands a Shopify projection to a synchronization run.
 * Feature gate: THREADFLO_SHOPIFY_OBSERVATIONS=1. This never confirms a mapping and never changes stock authority.
 * A page is stored with p_complete=false. Variants are deleted only by finalize_channel_sync_run after every
 * expected page of that run is stored. Idempotency lives in channel_sync_operations, scoped by business, shop, and operation.
 */
import { observationsFromState, type ObservationInput } from "./variant-review";
import type { DestinationState } from "../../provider-normalizers/projection-worker";

export const shopifyObservationsEnabled = () => process.env.THREADFLO_SHOPIFY_OBSERVATIONS === "1";

export type SyncCursor = { complete: boolean; interrupted: boolean; partialFailure: boolean; nextCursor: string | null; expired: boolean };

export type ObservationWrite = {
  businessId: string;
  account: string;
  shop: string;
  observedAt: string;
  eventId: string;
  locationId: string | null;
  cursor: SyncCursor;
  variants: ObservationInput[];
};

export type Queryable = { query: (sql: string, params?: unknown[]) => Promise<{ rows: Array<Record<string, unknown>> }> };

const RUN = /^[A-Za-z0-9_.:/-]{8,200}$/;

export function verifiedCatalogue(cursor: SyncCursor) {
  return cursor.complete && !cursor.interrupted && !cursor.partialFailure && !cursor.expired && cursor.nextCursor === null;
}

/** Pages are never a complete catalogue. The last page used to set complete=true and the database then deleted every earlier variant. */
export function chunkObservationWrite(write: ObservationWrite, size = 500): ObservationWrite[] {
  if (!write.variants.length) return [];
  const chunks: ObservationWrite[] = [];
  for (let index = 0; index < write.variants.length; index += size) {
    const last = index + size >= write.variants.length;
    chunks.push({
      ...write,
      eventId: `${write.eventId}:page:${chunks.length}`,
      variants: write.variants.slice(index, index + size),
      cursor: { ...write.cursor, complete: false, nextCursor: last ? null : "page" },
    });
  }
  return chunks;
}

export function observationWrite(input: {
  businessId: string;
  account: string;
  shop: string;
  observedAt: string;
  eventId: string;
  locationId?: string | null;
  state: DestinationState;
  cursor: SyncCursor;
}): ObservationWrite | { skipped: string } {
  if (!shopifyObservationsEnabled()) return { skipped: "disabled" };
  if (input.cursor.expired) return { skipped: "expired_connection" };
  if (!RUN.test(input.eventId)) return { skipped: "invalid_event" };
  if (input.shop !== input.account) return { skipped: "shop_account_mismatch" };
  return {
    businessId: input.businessId, account: input.account, shop: input.shop, observedAt: input.observedAt,
    eventId: input.eventId, locationId: input.locationId ?? null, variants: observationsFromState(input.state, input.account),
    cursor: { ...input.cursor, complete: false },
  };
}

export async function persistCatalogueSync(db: Queryable, input: {
  businessId: string;
  account: string;
  runId: string;
  observedAt: string;
  variants: ObservationInput[];
  pageSize?: number;
  authoritative: boolean;
  abandon?: boolean;
  providerEmpty?: boolean;
}) {
  if (!shopifyObservationsEnabled()) return { skipped: "disabled" as const };
  const size = input.pageSize ?? 500;
  const pages: ObservationInput[][] = [];
  for (let index = 0; index < input.variants.length; index += size) pages.push(input.variants.slice(index, index + size));
  if (input.authoritative && pages.length === 0 && input.providerEmpty !== true) {
    return { pages: [], finalize: { status: "refused", deleted: 0, reason: "missing_empty_evidence" } };
  }
  const stored = [];
  for (let ordinal = 0; ordinal < pages.length; ordinal += 1) {
    const { rows } = await db.query("select record_channel_sync_page($1,$2,$3,$4,$5,$6,$7::jsonb) r", [
      input.businessId, input.account, input.runId, `${input.runId}:page:${ordinal}`, input.observedAt, ordinal, JSON.stringify(pages[ordinal]),
    ]);
    stored.push(rows[0].r);
  }
  const { rows } = await db.query("select finalize_channel_sync_run($1,$2,$3,$4,$5,$6,$7,$8,$9) r", [
    input.businessId, input.account, input.runId, `${input.runId}:finalize`, input.observedAt,
    input.authoritative ? pages.length : null, input.authoritative, input.abandon === true, input.providerEmpty === true,
  ]);
  return { pages: stored, finalize: rows[0].r as { status: string; deleted: number; active?: number; replayed?: boolean; reason?: string } };
}

export async function runProjectedSync(db: Queryable, input: {
  businessId: string;
  account: string;
  shop: string;
  runId: string;
  observedAt: string;
  state: DestinationState;
  cursor: SyncCursor;
  pageSize?: number;
  providerReportedEmpty?: boolean;
}) {
  const write = observationWrite({ ...input, eventId: input.runId });
  if ("skipped" in write) return write;
  const reportedEmpty = input.providerReportedEmpty === true && write.variants.length === 0;
  return persistCatalogueSync(db, {
    businessId: write.businessId, account: write.account, runId: write.eventId, observedAt: write.observedAt,
    variants: write.variants, pageSize: input.pageSize,
    authoritative: verifiedCatalogue(input.cursor) && (write.variants.length > 0 || reportedEmpty),
    abandon: input.cursor.expired || input.cursor.interrupted,
    providerEmpty: reportedEmpty,
  });
}
