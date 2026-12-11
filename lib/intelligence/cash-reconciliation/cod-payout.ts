export type CodAllocation = {
  batch_id: string;
  remittance: string;
  allocation_id: string;
  shipment_reference: string;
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

function sumKnown(amounts: (string | null)[]) {
  if (!amounts.length) return null;
  let total = 0n;
  for (const amount of amounts) {
    if (amount === null) return null;
    total += BigInt(amount);
  }
  return total.toString();
}

/** A collection or balance is an observation about a shipment, never a per-installment flow. */
function sharedAmount(amounts: (string | null)[]) {
  return new Set(amounts).size === 1 ? amounts[0] : null;
}

export function readCodPayout(batch: string, allocations: CodAllocation[]) {
  const installments = allocations.filter(row => row.batch_id === batch);
  const shipmentRows = new Map<string, CodAllocation[]>();
  for (const row of installments) shipmentRows.set(row.shipment_reference, []);
  for (const row of allocations) shipmentRows.get(row.shipment_reference)?.push(row);

  const shipments = [...shipmentRows].map(([reference, rows]) => ({
    reference,
    collectedPaise: sharedAmount(rows.map(row => row.collected_paise)),
    awaitingPaise: sharedAmount(rows.map(row => row.awaiting_paise)),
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
