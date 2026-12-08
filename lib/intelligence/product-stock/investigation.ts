import type { Profile } from "./profile";

export function investigateCommercial(profile: Profile) {
  const { metrics, forecast } = profile;
  const records = (kinds: string[]) => profile.sourceRecords.filter(record => kinds.includes(record.kind)).slice(0, 12).map(record => record.id);
  return {
    version: "commercial-investigation-v2",
    observed: { available: metrics.available.value, recordedSales: metrics.gross.value, returned: metrics.returned.value,
      oldestAvailableDays: metrics.oldestAvailable.value, unit: profile.unit, salesCoverage: profile.salesCoverage, shortageOn: profile.projection?.expected?.shortageOn ?? null },
    explanations: [
      { kind: "availability", supporting: records(["stock_observation", "inventory_unit", "inventory_snapshot"]),
        evidence: profile.stockoutDays ? "A verified unavailable day occurred in the observed window." : "Review recorded availability before interpreting sales.",
        counterevidence: forecast.daysAvailable ? `${forecast.daysAvailable} verified available sales days were observed.` : null,
        missing: forecast.daysAvailable ? null : "Continuous sellable availability is unverified." },
      { kind: "exposure", supporting: [], evidence: null, counterevidence: null, missing: "No authorised placement, campaign exposure or product conversion series was attributed to this scope." },
      { kind: "customer_interest", supporting: profile.demandEvidence.map(record => record.id), evidence: profile.demandEvidence.length
        ? "Staff recorded explicit customer observations." : null, counterevidence: null,
        missing: "Observations are voluntary and do not establish total demand." },
      { kind: "returns", supporting: [...profile.returnEvidence.map(record => record.return_id), ...records(["sale_line"])].slice(0, 12),
        evidence: [metrics.returned.value === null ? null : `${metrics.returned.value} matched returned units in the issued-sales cohort.`,
          ...(profile.returnEvidence.length ? [`Scoped return events include ${[...new Set(profile.returnEvidence.map(record => record.reason ?? record.condition).filter(Boolean))].join(", ") || "unclassified observations"}.`] : [])
        ].filter(Boolean).join(" ") || null,
        counterevidence: metrics.returned.value === 0 ? "No matched returns in the recorded cohort." : null,
        missing: "Unclassified reasons and supplier responsibility need separately verified records." },
      { kind: "supplier", supporting: profile.supplierEvidence.slice(0, 12).map(ref => ref.id),
        evidence: profile.projection?.beforeArrival ? "Projected shortage precedes the next dated arrival." : null, counterevidence: null,
        missing: profile.incoming === null ? "Outstanding quantities and promised arrivals are not fully evidenced." : null },
      { kind: "price_and_mix", supporting: records(["sale_line","commerce_line"]), evidence: profile.variant ? "Sales are scoped to an exact variant." : null,
        counterevidence: null, missing: "Matched price-change, comparable variant and exposure evidence are needed to assess cause." },
    ],
    suggestedNextAction: profile.projection?.beforeArrival ? "Review the dated commitment and options before the projected shortage."
      : "Review placement and verified customer observations before changing purchasing or price.",
  };
}
