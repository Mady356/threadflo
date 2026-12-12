/**
 * Hands a Shopify projection to record_channel_variant_observations.
 * Feature gate: THREADFLO_SHOPIFY_OBSERVATIONS=1. This never confirms a mapping.
 * An unfinished page, a partial failure, or an interrupted run is not evidence that missing variants were deleted.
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

export type AppliedObservation = { eventId: string; account: string; complete: boolean; count: number; result: unknown };

const EVENT = /^[A-Za-z0-9_.:/-]{8,200}$/;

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
  if (!EVENT.test(input.eventId)) return { skipped: "invalid_event" };
  if (input.shop !== input.account) return { skipped: "shop_account_mismatch" };
  const variants = observationsFromState(input.state, input.account);
  const complete = input.cursor.complete && !input.cursor.interrupted && !input.cursor.partialFailure && input.cursor.nextCursor === null;
  return {
    businessId: input.businessId, account: input.account, shop: input.shop, observedAt: input.observedAt,
    eventId: input.eventId, locationId: input.locationId ?? null, variants,
    cursor: { ...input.cursor, complete },
  };
}

export function chunkObservationWrite(write: ObservationWrite, size = 500): ObservationWrite[] {
  const chunks: ObservationWrite[] = [];
  for (let index = 0; index < write.variants.length; index += size) {
    const last = index + size >= write.variants.length;
    chunks.push({ ...write, eventId: `${write.eventId}:${chunks.length}`, variants: write.variants.slice(index, index + size), cursor: { ...write.cursor, complete: write.cursor.complete && last, nextCursor: last ? write.cursor.nextCursor : "page" } });
  }
  return chunks.length ? chunks : [{ ...write, variants: [], cursor: { ...write.cursor, complete: write.cursor.complete } }];
}

export async function publishProjectedObservations(input: {
  businessId: string;
  account: string;
  shop: string;
  observedAt: string;
  eventId: string;
  locationId?: string | null;
  state: DestinationState;
  cursor: SyncCursor;
  applied: Map<string, AppliedObservation>;
  record: (write: ObservationWrite) => Promise<unknown>;
}): Promise<AppliedObservation | { skipped: string }> {
  const write = observationWrite(input);
  if ("skipped" in write) return write;
  const prior = input.applied.get(`${write.businessId}:${write.eventId}`);
  if (prior) return prior;
  const result = await input.record(write);
  const saved = { eventId: write.eventId, account: write.account, complete: write.cursor.complete, count: write.variants.length, result };
  input.applied.set(`${write.businessId}:${write.eventId}`, saved);
  return saved;
}
