/**
 * Courier rate card and zone table shapes shared by the courier bill audit and the
 * courier chooser (INT-AGT-008, build-for-review).
 *
 * Nothing here is a default rate. A rate card or zone table exists only when the shop
 * supplies it, and each carries a `source` saying where the shop took it from (a signed
 * rate card, a contract, the courier panel). Without one, callers abstain.
 */

export type FreightRate = {
  /** Zone label exactly as the courier's rate card names it. */
  zone: string;
  /** Freight for the first weight slab, integer paise. */
  firstSlabPaise: number;
  /** Freight for each further slab, integer paise. */
  additionalSlabPaise: number;
};

export type CourierRateCard = {
  courierAccount: string;
  /** Where these rates came from, e.g. "Rate card PDF dated 2026-10-01". Required. */
  source: string;
  /** Billing weight slab in grams; null when the rate card does not state it. */
  slabGrams: number | null;
  /** Forward freight by zone; empty when not supplied. */
  freight: FreightRate[];
  /** COD fee as basis points of the COD amount (150 = 1.5%); null when not supplied. */
  codFeeBps: number | null;
  /** Minimum COD fee per shipment, integer paise; null when not supplied. */
  codFeeMinPaise: number | null;
};

/** One row of a courier's zone table: PIN prefixes (1–6 digits) to a zone label. */
export type ZoneRule = {
  originPinPrefix: string;
  destinationPinPrefix: string;
  zone: string;
};

export type ZoneTable = {
  courierAccount: string | null;
  /** Where the table came from. Required. */
  source: string;
  rules: ZoneRule[];
};

export const zoneKey = (zone: string | null | undefined) =>
  (zone ?? "").trim().toUpperCase().replace(/\s+/g, " ");

const validPrefix = (value: string) => /^\d{1,6}$/.test(value);

/**
 * Most specific rule matching the PIN pair. Returns null when no rule matches, or when
 * equally specific rules disagree (the table is then ambiguous for this pair).
 */
export function zoneFor(
  table: ZoneTable,
  originPin: string | null,
  destinationPin: string | null,
): string | null {
  if (!originPin || !destinationPin) return null;
  let best = -1;
  let zones = new Set<string>();
  for (const rule of table.rules) {
    if (
      !validPrefix(rule.originPinPrefix) ||
      !validPrefix(rule.destinationPinPrefix) ||
      !zoneKey(rule.zone)
    )
      continue;
    if (
      !originPin.startsWith(rule.originPinPrefix) ||
      !destinationPin.startsWith(rule.destinationPinPrefix)
    )
      continue;
    const specificity =
      rule.originPinPrefix.length + rule.destinationPinPrefix.length;
    if (specificity > best) {
      best = specificity;
      zones = new Set([zoneKey(rule.zone)]);
    } else if (specificity === best) zones.add(zoneKey(rule.zone));
  }
  return zones.size === 1 ? [...zones][0] : null;
}

const wholePaise = (value: number | null | undefined): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0;

/** Weight rounded up to the card's slab; null when the slab is not stated. */
export function slabWeightGrams(
  card: Pick<CourierRateCard, "slabGrams"> | null | undefined,
  grams: number,
): number | null {
  const slab = card?.slabGrams;
  if (!slab || !Number.isSafeInteger(slab) || slab <= 0) return null;
  return Math.max(1, Math.ceil(grams / slab)) * slab;
}

/** Forward freight from the rate card for a zone and weight; null when it cannot be computed. */
export function expectedFreightPaise(
  card: CourierRateCard | null | undefined,
  zone: string | null,
  grams: number | null,
): bigint | null {
  if (!card || !zone || grams === null || !(grams > 0)) return null;
  const billable = slabWeightGrams(card, grams);
  if (billable === null) return null;
  const rates = card.freight.filter((r) => zoneKey(r.zone) === zoneKey(zone));
  if (rates.length !== 1) return null;
  const rate = rates[0];
  if (!wholePaise(rate.firstSlabPaise) || !wholePaise(rate.additionalSlabPaise))
    return null;
  const slabs = billable / card.slabGrams!;
  return (
    BigInt(rate.firstSlabPaise) +
    BigInt(rate.additionalSlabPaise) * BigInt(slabs - 1)
  );
}

/**
 * COD fee from the rate card: the percentage of the COD amount, or the minimum fee when
 * that is higher. Rounded up to a whole paisa. Null when the card has no COD percentage.
 */
export function expectedCodFeePaise(
  card: CourierRateCard | null | undefined,
  codAmountPaise: bigint | null,
): bigint | null {
  if (!card || codAmountPaise === null) return null;
  if (!wholePaise(card.codFeeBps)) return null;
  const byRate = (codAmountPaise * BigInt(card.codFeeBps) + 9_999n) / 10_000n;
  const minimum = wholePaise(card.codFeeMinPaise)
    ? BigInt(card.codFeeMinPaise)
    : 0n;
  return byRate > minimum ? byRate : minimum;
}
