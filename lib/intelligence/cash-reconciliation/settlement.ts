import type { CodAllocation } from "./cod-payout";

export type Allocation = {
  kind: "capture" | "fee" | "refund";
  source_reference: string;
  amount_paise: string;
  order_id: string | null;
};

export type Credit = {
  statement_record: string;
  settlement_reference: string;
  amount_paise: string;
  booked_at: string;
  correction_batch_id: string | null;
  verified_batch_id?: string | null;
  import_digest?: string | null;
  import_name?: string | null;
  import_line?: number | null;
  link_reference?: string | null;
};

const rupees = new Intl.NumberFormat("en-IN");
export function formatPaise(paise: string) {
  const value = BigInt(paise);
  const absolute = value < 0n ? -value : value;
  return `${value < 0n ? "−" : ""}₹${rupees.format(absolute / 100n)}.${String(absolute % 100n).padStart(2, "0")}`;
}

export function reconcileSettlement(
  batch: { id: string; settlement_reference: string | null; reference_matches: number },
  allocations: Allocation[],
  credits: Credit[],
  codPayout?: { expectedPaise: string | null; pendingOnly: boolean },
) {
  const totals = { capture: 0n, fee: 0n, refund: 0n };
  for (const line of allocations) totals[line.kind] += BigInt(line.amount_paise);
  const expected = codPayout
    ? (codPayout.expectedPaise === null ? null : BigInt(codPayout.expectedPaise))
    : totals.capture - totals.fee - totals.refund;

  const linked: Credit[] = [];
  const excluded: { credit: Credit; reason: "unrelated" | "ambiguous" | "reference_conflict" }[] = [];
  for (const credit of credits) {
    const owner = credit.verified_batch_id ?? credit.correction_batch_id;
    if (credit.verified_batch_id && credit.correction_batch_id && credit.verified_batch_id !== credit.correction_batch_id) {
      if ([credit.verified_batch_id, credit.correction_batch_id].includes(batch.id))
        excluded.push({ credit, reason: "reference_conflict" });
      continue;
    }
    if (owner && owner !== batch.id) continue;
    if (credit.settlement_reference !== batch.settlement_reference) {
      excluded.push({ credit, reason: owner === batch.id ? "reference_conflict" : "unrelated" });
    } else if (owner === batch.id || batch.reference_matches === 1) {
      linked.push(credit);
    } else {
      excluded.push({ credit, reason: "ambiguous" });
    }
  }
  const actual = linked.length ? linked.reduce((sum, credit) => sum + BigInt(credit.amount_paise), 0n) : null;
  const blocked = excluded.some(({ reason }) => reason !== "unrelated");
  const difference = actual === null || expected === null || blocked ? null : expected - actual;
  const status = blocked ? "reference_review"
    : expected === null ? (codPayout?.pendingOnly ? "awaiting_courier_payout" : "expected_payout_unknown")
    : difference === null ? "awaiting_bank_evidence"
    : difference === 0n ? "matched" : "discrepancy";
  return {
    capturePaise: String(totals.capture), feePaise: String(totals.fee), refundPaise: String(totals.refund),
    expectedPaise: expected?.toString() ?? null, actualPaise: actual?.toString() ?? null,
    differencePaise: difference?.toString() ?? null, linked, excluded, status,
  } as const;
}

export type SettlementCheck = ReturnType<typeof reconcileSettlement>;
export type CaseEvidence = Pick<SettlementCheck, "expectedPaise" | "actualPaise" | "differencePaise" | "linked">
  & Partial<Pick<SettlementCheck, "status" | "excluded">>
  & { courierAllocations?: CodAllocation[] }; // Older cases predate these fields.

export function settlementTransition(previous: "open" | "resolved" | undefined, current: SettlementCheck["status"]) {
  if (previous === "resolved" && current !== "matched") return "reopened";
  if (previous === "open" && current === "matched") return "resolved";
  if (!previous && current === "discrepancy") return "opened";
  return null;
}

export function caseEvidence(check: SettlementCheck): CaseEvidence {
  const { expectedPaise, actualPaise, differencePaise, linked, status, excluded } = check;
  return { expectedPaise, actualPaise, differencePaise, linked, status,
    excluded: excluded.filter(record => record.reason !== "unrelated") };
}
