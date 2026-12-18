import type { Day } from "./forecast";

const day = 86400000;
const methods = ["available_mean", "recent_weighted", "damped_trend", "intermittent"] as const;
type Method = typeof methods[number];
const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
const absolute = (a: number, b: number) => Math.abs(a - b);
const observed = (row: Day | undefined): row is Day & { sold: number } =>
  !!row && row.availability === "available" && row.sold !== null && Number.isFinite(row.sold) && row.sold >= 0;

function rates(rows: Day[], origin: number, horizon: number): Record<Method, number> | null {
  const prior = rows.filter(row => Date.parse(row.date) < origin && Date.parse(row.date) >= origin - 56 * day && Date.parse(row.knownAt) <= origin);
  const available = prior.filter(observed);
  if (prior.length < 28 || available.length < 21 || available.length / prior.length < 0.5 ||
      Date.parse(available.at(-1)!.date) < origin - 3 * day) return null;
  const sales = available.map(row => row.sold);
  const baseline = mean(sales);
  const recent = available.filter(row => Date.parse(row.date) >= origin - 14 * day).map(row => row.sold);
  const positive = sales.filter(n => n > 0);
  let weight = 0, total = 0;
  for (const row of available) {
    const w = 2 ** (-(origin - Date.parse(row.date)) / (day * 14));
    weight += w; total += row.sold * w;
  }
  const recency = total / weight;
  const last = recent.length >= 7 ? mean(recent) : baseline;
  const trend = Math.max(0, Math.min(Math.max(last, baseline) * 1.5, last + (last - baseline) * Math.min(horizon / 28, 0.5)));
  // Shrink the observed nonzero frequency toward its recent frequency when enough zero-demand days are verified.
  const intermittent = positive.length && positive.length / sales.length < 0.5 && recent.length >= 7
    ? mean(positive) * (positive.length / sales.length + recent.filter(n => n > 0).length / recent.length) / 2 : baseline;
  return { available_mean: baseline * horizon, recent_weighted: recency * horizon, damped_trend: trend * horizon, intermittent: intermittent * horizon };
}

type Trial = { origin: number; settledAt: number; expected: Record<Method, number>; actual: number };
const select = (trials: Trial[], now: number): Method => {
  const eligible = trials.filter(trial => trial.settledAt <= now).slice(-36);
  if (eligible.length < 8) return methods[0];
  const error = (method: Method) => mean(eligible.map(row => absolute(row.expected[method], row.actual)));
  const baseline = error(methods[0]);
  return methods.reduce<Method>((best, candidate) => error(candidate) < Math.min(baseline * 0.95, error(best)) ? candidate : best, methods[0]);
};

function band(point: number, errors: number[]) {
  if (errors.length < 8) return null;
  const rank = Math.ceil((errors.length + 1) * 0.8);
  const width = [...errors].sort((a, b) => a - b)[rank - 1];
  return [Math.max(0, point - width), point + width] as const;
}

/** Newest version visible at each origin, then keep one test origin per horizon for calibration and scoring. */
export function evaluateDemandMethods(input: Day[], asOf: string, horizon: number) {
  const end = Math.floor(Date.parse(asOf) / day) * day;
  const versions = [...input].filter(row => Number.isFinite(Date.parse(row.date)) && Number.isFinite(Date.parse(row.knownAt)) && Date.parse(row.knownAt) <= end)
    .sort((a, b) => a.knownAt.localeCompare(b.knownAt)).slice(-900);
  const visible = (time: number) => [...new Map(versions.filter(row => Date.parse(row.knownAt) <= time).map(row => [row.date, row])).values()]
    .sort((a, b) => a.date.localeCompare(b.date));
  const trials: Trial[] = [];
  const scored: { actual: number; predicted: number; baseline: number; covered: boolean | null }[] = [];
  const selectedErrors: { error: number; settledAt: number }[] = [];
  const final = new Map(visible(end).map(row => [Date.parse(row.date), row]));
  for (let origin = end - 350 * day; origin + horizon * day <= end; origin += horizon * day) {
    const prediction = rates(visible(origin), origin, horizon);
    const test = Array.from({ length: horizon }, (_, index) => final.get(origin + index * day));
    if (!prediction || !test.every(observed)) continue;
    const settledAt = Math.max(origin + horizon * day, ...test.map(row => Date.parse(row.knownAt)));
    const actual = test.reduce((sum, row) => sum + row.sold, 0);
    const chosen = select(trials, origin);
    const expected = prediction[chosen];
    const interval = band(expected, selectedErrors.filter(row => row.settledAt <= origin).map(row => row.error));
    scored.push({ actual, predicted: expected, baseline: prediction.available_mean,
      covered: interval ? actual >= interval[0] && actual <= interval[1] : null });
    trials.push({ origin, settledAt, expected: prediction, actual });
    selectedErrors.push({ error: absolute(expected, actual), settledAt });
  }
  const method = select(trials, end);
  const forecast = rates(visible(end), end, horizon);
  const point = forecast?.[method] ?? null;
  const mae = scored.length ? mean(scored.map(row => absolute(row.actual, row.predicted))) : null;
  const baselineMae = scored.length ? mean(scored.map(row => absolute(row.actual, row.baseline))) : null;
  const scale = scored.length > 1 ? mean(scored.slice(1).map((row, i) => absolute(row.actual, scored[i].actual))) : 0;
  const eligibleIntervals = scored.filter(row => row.covered !== null);
  return { method, expected: point, interval: point === null ? null : band(point, selectedErrors.map(row => row.error)),
    revision: "demand-method-selection-v2", trainingDays: 56, horizon, origins: scored.length, mae, baselineMae,
    bias: scored.length ? mean(scored.map(row => row.predicted - row.actual)) : null, scaledError: scale > 0 && mae !== null ? mae / scale : null,
    intervalOrigins: eligibleIntervals.length,
    coverage: eligibleIntervals.length ? mean(eligibleIntervals.map(row => Number(row.covered))) : null };
}
