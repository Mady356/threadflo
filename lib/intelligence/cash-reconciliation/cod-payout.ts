export type CodObservation = {
  collected_paise: string | null;
  awaiting_paise: string | null;
  deduction_paise: string | null;
  remittance_amount_paise: string | null;
  payout_status: "completed" | "pending" | null;
  processed_at: string | null;
  bank_reference: string | null;
  import_digest: string;
  import_line: number;
  import_name: string | null;
};

export type CodAllocation = CodObservation & {
  batch_id: string;
  remittance: string;
  allocation_id: string;
  shipment_reference: string;
  prior_pending?: CodObservation | null;
};

function sumKnown(amounts: (string | null)[]) {
  if (!amounts.length) return null;
  let total = 0n;
  for (const amount of amounts) {
    if (amount === null) return null;
    total += BigInt(amount);
  }
  return total.toString();
}

function sharedAmount(amounts: (string | null)[]) {
  return new Set(amounts).size === 1 ? amounts[0] : null;
}

function shipmentBalance(rows: CodAllocation[]) {
  // A completion supersedes shipment balances from the same export as its earlier pending observation.
  const superseded = new Set(rows.flatMap(row => row.prior_pending && row.prior_pending.import_digest !== row.import_digest
    ? [row.prior_pending.import_digest] : []));
  const reports = rows.filter(row => !superseded.has(row.import_digest));
  const latest = reports.reduce<string | null>((date, row) =>
    row.payout_status === "completed" && row.processed_at && (!date || row.processed_at > date)
      ? row.processed_at : date, null);
  // Earlier dated completions are historical. Undated reports cannot be ordered against the latest date.
  const current = reports.filter(row => row.payout_status !== "completed" || !row.processed_at || row.processed_at === latest);
  const awaitingPaise = sharedAmount(current.map(row => row.awaiting_paise));
  const awaitingSource = awaitingPaise === null ? null
    : current.find(row => row.payout_status === "completed" && row.processed_at === latest) ?? current[0];
  return { awaitingPaise, awaitingSource };
}

export function readCodPayout(batch: string, allocations: CodAllocation[]) {
  const installments = allocations.filter(row => row.batch_id === batch);
  const shipmentRows = new Map<string, CodAllocation[]>();
  for (const row of installments) shipmentRows.set(row.shipment_reference, []);
  for (const row of allocations) shipmentRows.get(row.shipment_reference)?.push(row);

  const shipments = [...shipmentRows].map(([reference, rows]) => ({
    reference,
    // Collection is a shipment fact. An omitted value does not erase earlier collection evidence.
    collectedPaise: sharedAmount(rows.flatMap(row =>
      [row.collected_paise, row.prior_pending?.collected_paise].filter(amount => amount != null))),
    ...shipmentBalance(rows),
    allocations: rows,
  }));
  // The recorded remittance amount is already net of deductions for completed rows.
  const completed = installments.filter(row => row.payout_status === "completed");
  const expectedPaise = installments.some(row => row.payout_status === null)
    ? null : sumKnown(completed.map(row => row.remittance_amount_paise));
  return {
    expectedPaise,
    pendingOnly: installments.length > 0 && installments.every(row => row.payout_status === "pending"),
    collectedPaise: sumKnown(shipments.map(row => row.collectedPaise)),
    awaitingPaise: sumKnown(shipments.map(row => row.awaitingPaise)),
    shipments,
    installments,
  };
}
