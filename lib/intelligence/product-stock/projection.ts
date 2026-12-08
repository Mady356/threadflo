import { dateAdd } from "../reports";

export type Arrival = { id: string; quantity: number; arrivesOn: string | null; latestOn?: string | null; originalPromiseOn?: string; committedOn?: string; certainty?: "confirmed" | "expected" | "planned" | "cancelled" };
export type Commitment = { id: string; quantity: number; on: string; alreadyReserved: boolean };
export type ProjectionInput = {
  origin: string; opening: number | null; horizon: number; demand: number | null; range: readonly [number, number] | null;
  incoming: Arrival[] | null; commitments?: Commitment[]; commitmentsComplete?: boolean; deliveryDays?: number[];
};

export function overdueOutboundQuantity({ origin, commitments }: Pick<ProjectionInput, "origin" | "commitments">) {
  return (commitments ?? []).reduce((total, order) =>
    !order.alreadyReserved && order.quantity > 0 && order.on < origin ? total + order.quantity : total, 0);
}

export const overdueOutboundReason = "Overdue outbound orders still have unreserved quantities. Reconcile them before relying on the projection.";

function trajectory(input: ProjectionInput, demand: number, conservative: boolean) {
  let available = input.opening!;
  const days = Array.from({ length: input.horizon }, (_, index) => {
    const date = dateAdd(input.origin, index);
    const arrivals = (input.incoming ?? []).filter(lot => lot.certainty !== "planned" && lot.certainty !== "cancelled" &&
      (!conservative || lot.certainty !== "expected") &&
      (conservative && lot.latestOn ? lot.latestOn : lot.arrivesOn) === date).reduce((sum, lot) => sum + lot.quantity, 0);
    const commitments = (input.commitments ?? []).filter(lot => !lot.alreadyReserved && lot.on === date).reduce((sum, lot) => sum + lot.quantity, 0);
    const opening = available;
    const balance = opening + arrivals - demand - commitments;
    available = Math.max(0, balance);
    return { date, opening, arrivals, demand, commitments, balance, reachesZero: balance <= 1e-8, unavailable: Math.max(0, -balance) };
  });
  return {
    zeroOn: days.find(day => day.reachesZero)?.date ?? null,
    shortageOn: days.find(day => day.unavailable > 1e-8)?.date ?? null,
    shortageDays: days.filter(day => day.unavailable > 1e-8).length,
    unservedUnits: days.reduce((sum, day) => sum + day.unavailable, 0),
    days,
  };
}

export function projectAvailability(input: ProjectionInput) {
  const missing: string[] = [];
  if (input.opening === null) missing.push("Verified opening sellable stock is unavailable.");
  if (input.demand === null) missing.push("There is insufficient demand evidence for a forward balance.");
  if (input.incoming === null) missing.push("Outstanding commitments are incomplete. The stock-only scenario may overstate risk.");
  const overdueOrUndated = input.incoming?.some(lot => lot.certainty !== "planned" && lot.certainty !== "cancelled" &&
    (!lot.arrivesOn || lot.arrivesOn < input.origin));
  if (overdueOrUndated) missing.push("Overdue or undated receipts were excluded from the dated projection.");
  if (input.commitmentsComplete === false) missing.push("Some accepted orders lack a verified location, variant or due date for this projection.");
  const overdueUnreserved = overdueOutboundQuantity(input);
  if (overdueUnreserved > 0) missing.push(overdueOutboundReason);
  const complete = input.incoming !== null && !overdueOrUndated && input.commitmentsComplete !== false && overdueUnreserved === 0;
  if (input.opening === null || input.demand === null) return { expected: null, conservative: null, lowerDemand: null, missing, complete, overdueUnreserved, earliestReviewedPurchase: null, conservativePurchase: null, timing: "unknown" as const,
    nextArrival: null, beforeArrival: null, newPurchaseCanPrevent: null, resolvesAfterArrival: null };
  const expected = trajectory(input, input.demand / input.horizon, false);
  const conservative = input.range ? trajectory(input, input.range[1] / input.horizon, true) : null;
  const lowerDemand = input.range ? trajectory(input, input.range[0] / input.horizon, false) : null;
  const nextArrival = (input.incoming ?? []).filter(lot => lot.certainty !== "planned" && lot.certainty !== "cancelled" && lot.arrivesOn && lot.arrivesOn >= input.origin)
    .map(lot => lot.arrivesOn!).sort()[0] ?? null;
  const lead = [...(input.deliveryDays ?? [])].sort((a, b) => a - b);
  const firstDelivery = lead.length >= 3 ? dateAdd(input.origin, lead[Math.ceil(lead.length / 2) - 1]) : null;
  const conservativePurchase = lead.length >= 3 ? dateAdd(input.origin, lead.at(-1)!) : null;
  const beforeArrival = expected.shortageOn && nextArrival ? expected.shortageOn < nextArrival : null;
  const resolvesAfterArrival = expected.shortageOn && nextArrival ? expected.days.some(day => day.date >= nextArrival && day.date > expected.shortageOn! && day.balance > 0) : null;
  return { expected, conservative, lowerDemand, missing, complete, overdueUnreserved, nextArrival, beforeArrival, resolvesAfterArrival,
    earliestReviewedPurchase: firstDelivery, conservativePurchase,
    newPurchaseCanPrevent: expected.shortageOn && conservativePurchase ? conservativePurchase <= expected.shortageOn : null,
    timing: !complete ? "stock_only" as const : expected.shortageOn ? "expected" as const : conservative?.shortageOn ? "adverse" as const : "covered" as const };
}

export type StockoutTrial = { evidence: ProjectionInput; observedOn: string | null; complete: boolean };
export function stockoutEvaluation(trials: StockoutTrial[]) {
  type Score = { truePositive: number; falsePositive: number; trueNegative: number; falseNegative: number; abstained: number; lead: number[] };
  const newScore = (): Score => ({ truePositive: 0, falsePositive: 0, trueNegative: 0, falseNegative: 0, abstained: 0, lead: [] });
  const scores = { projection: newScore(), openingOnlyV1: newScore(), lowStock: newScore(), daysOfCover: newScore() };
  for (const { evidence, observedOn, complete } of trials) {
    const opened = evidence.opening;
    const demand = evidence.demand;
    const compare = (score: Score, predicted: boolean | null) => {
      if (!complete || predicted === null) { score.abstained++; return; }
      if (predicted && observedOn) { score.truePositive++; score.lead.push((Date.parse(observedOn) - Date.parse(evidence.origin)) / 86400000); }
      else if (predicted) score.falsePositive++;
      else if (observedOn) score.falseNegative++;
      else score.trueNegative++;
    };
    const projection = projectAvailability(evidence);
    compare(scores.projection, projection.expected && projection.complete ? !!projection.expected.shortageOn : null);
    compare(scores.openingOnlyV1, opened !== null && demand !== null ? opened < demand : null);
    compare(scores.lowStock, opened !== null ? opened <= 3 : null);
    compare(scores.daysOfCover, opened !== null && demand !== null ? opened < demand / evidence.horizon * Math.min(3, evidence.horizon) : null);
  }
  return Object.fromEntries(Object.entries(scores).map(([label, score]) => {
    const { lead, ...counts } = score;
    return [label, { ...counts, precision: score.truePositive + score.falsePositive ? score.truePositive / (score.truePositive + score.falsePositive) : null,
      recall: score.truePositive + score.falseNegative ? score.truePositive / (score.truePositive + score.falseNegative) : null,
      warningDays: lead.length ? lead.reduce((a, b) => a + b, 0) / lead.length : null }];
  }));
}
