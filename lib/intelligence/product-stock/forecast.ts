export const FORECAST_VERSION = "available-day-mean/conformal-absolute-error-v1";
const DAY = 86_400_000;
export const MIN_AVAILABLE_DAYS = 21;
const TRAIN_DAYS = 56;
const MIN_ERRORS = 12;

export type Day = {
  date: string;
  sold: number | null;
  availability: "available" | "unavailable" | "partial" | "unknown";
  /** Both the sales day and its whole-day availability classification are final by this instant. */
  knownAt: string;
  openingAvailable?: number;
};
type Prediction = { expected: number; baseline: number; days: number; observed: number };
type Trial = { actual: number; forecast: number; baseline: number; lower: number | null; upper: number | null };
const dayNumber = (date: string) => Date.parse(date + "T00:00:00Z") / DAY;
const mean = (values: number[]) => values.reduce((total, value) => total + value, 0) / values.length;
const usable = (day: Day): day is Day & { sold: number } =>
  day.availability === "available" && day.sold !== null && Number.isFinite(day.sold) && day.sold >= 0;

function predict(rows: Day[], origin: number, horizon: number): Prediction | null {
  const prior = rows.filter(row => dayNumber(row.date) < origin && dayNumber(row.date) >= origin - TRAIN_DAYS
    && Date.parse(row.knownAt) <= origin * DAY);
  const known = prior.filter(usable);
  if (new Set(prior.map(row => row.date)).size < 28 || known.length < MIN_AVAILABLE_DAYS ||
      dayNumber(known.at(-1)!.date) < origin - 3 || known.length / prior.length < 0.5) return null;
  const lastWeek = known.filter(row => dayNumber(row.date) >= origin - 7);
  return { expected: mean(known.map(row => row.sold)) * horizon,
    baseline: mean((lastWeek.length ? lastWeek : known).map(row => row.sold)) * horizon,
    days: prior.length, observed: known.length };
}

function interval(errors: number[], expected: number) {
  if (errors.length < MIN_ERRORS) return null;
  const rank = Math.ceil(0.8 * (errors.length + 1));
  if (rank > errors.length) return null;
  const width = [...errors].sort((a, b) => a - b)[rank - 1];
  return [Math.max(0, expected - width), expected + width] as const;
}

function ordered(history: Day[]) {
  const rows = history.filter(row => Number.isInteger(dayNumber(row.date)) && Number.isFinite(Date.parse(row.knownAt)))
    .sort((a, b) => a.date.localeCompare(b.date));
  // Conflicting or repeated observations require review before a day contributes.
  const counts = new Map<string, number>();
  for (const row of rows) counts.set(row.date, (counts.get(row.date) ?? 0) + 1);
  return rows.filter(row => counts.get(row.date) === 1);
}

function stockoutBacktest(rows: Day[], byDate: Map<number, Day>, end: number, horizon: number) {
  const scores = { origins: 0, truePositive: 0, falsePositive: 0, trueNegative: 0, falseNegative: 0 };
  for (const row of rows) {
    const origin = dayNumber(row.date);
    if (origin + horizon > end || row.openingAvailable === undefined || !Number.isFinite(row.openingAvailable) || row.openingAvailable < 0) continue;
    const forecast = predict(rows, origin, horizon);
    const test = Array.from({ length: horizon }, (_, offset) => byDate.get(origin + offset));
    if (!forecast || !test.every(day => day && day.availability !== "unknown" && Date.parse(day.knownAt) <= end * DAY)) continue;
    // Diagnostic for the nominal opening-stock threshold. Replenishment during the window is an uncontrolled input.
    const observed = test.some(day => day?.availability === "unavailable");
    const flagged = row.openingAvailable < forecast.expected;
    scores.origins++;
    if (observed && flagged) scores.truePositive++;
    else if (!observed && flagged) scores.falsePositive++;
    else if (observed) scores.falseNegative++;
    else scores.trueNegative++;
  }
  return scores.origins ? scores : null;
}

function evaluate(rows: Day[], end: number, horizon: number, currentStock?: number) {
  const byDate = new Map(rows.map(row => [dayNumber(row.date), row]));
  const settled: { error: number; knownAt: number }[] = [];
  const trials: Trial[] = [];
  for (const row of rows) {
    const origin = dayNumber(row.date);
    if (origin + horizon > end) break;
    const forecast = predict(rows, origin, horizon);
    const test = Array.from({ length: horizon }, (_, offset) => byDate.get(origin + offset));
    if (!forecast || !test.every((candidate): candidate is Day & { sold: number } => !!candidate && usable(candidate))) continue;
    const knownAt = Math.max((origin + horizon) * DAY, ...test.map(candidate => Date.parse(candidate.knownAt)));
    if (knownAt > end * DAY) continue;
    const actual = test.reduce((total, row) => total + row.sold, 0);
    const band = interval(settled.filter(item => item.knownAt <= origin * DAY).map(item => item.error), forecast.expected);
    trials.push({ actual, forecast: forecast.expected, baseline: forecast.baseline, lower: band?.[0] ?? null, upper: band?.[1] ?? null });
    settled.push({ error: Math.abs(forecast.expected - actual), knownAt });
  }
  const errors = settled.map(r => r.error);
  const bands = trials.filter(row => row.lower !== null && row.upper !== null);
  const stats = {
    origins: trials.length, mae: trials.length ? mean(errors) : null,
    bias: trials.length ? mean(trials.map(row => row.forecast - row.actual)) : null,
    baselineMae: trials.length ? mean(trials.map(row => Math.abs(row.baseline - row.actual))) : null,
    intervalOrigins: bands.length,
    intervalCoverage: bands.length ? mean(bands.map(row => Number(row.actual >= row.lower! && row.actual <= row.upper!))) : null,
    stockoutPerformance: stockoutBacktest(rows, byDate, end, horizon),
    stockoutLimitation: "Scores the nominal opening-stock threshold only when opening balances and availability labels exist. Later receipts are uncontrolled.",
  };
  const forecast = predict(rows, end, horizon);
  const band = forecast ? interval(errors, forecast.expected) : null;
  const risk = forecast && band && currentStock != null
    ? currentStock < band[0] ? "high" : currentStock < band[1] ? "watch" : "covered_in_range"
    : "unknown";
  return { stats, forecast, band, risk };
}

export function demandForecast(history: Day[], asOf: string, horizon: number, currentStock?: number) {
  const end = Math.floor(Date.parse(asOf) / DAY);
  if (!Number.isFinite(end) || !Number.isInteger(horizon) || horizon < 1 || horizon > 30) throw new Error("Invalid forecast horizon");
  const rows = ordered(history.filter(row => Date.parse(row.knownAt) <= Date.parse(asOf))).slice(-180);
  const { stats, forecast, band, risk } = evaluate(rows, end, horizon, currentStock);
  const missing = !forecast ? ["Need 28 observed days, at least 21 verified available sales days, and recent observations."] :
    !band ? ["Too few completed, fully available rolling-origin windows for an empirical range."] : [];
  return { method: FORECAST_VERSION, horizon, expected: forecast?.expected ?? null, interval: band,
    risk, daysAvailable: forecast?.observed ?? 0, daysObserved: forecast?.days ?? 0,
    daysOfAvailableStock: forecast && forecast.expected > 0 && currentStock != null ? currentStock * horizon / forecast.expected : null,
    validation: stats, missing,
    assumptions: ["Mean gross recorded sales on verified available days, multiplied by horizon.",
      "Fully unavailable and unverified days are excluded. Unmet demand is unobserved.",
      "Range uses absolute errors from earlier fully observed windows at the same horizon. Nominal 80% calibration is descriptive, with no coverage guarantee.",
      "Stockout flag compares available units with the empirical range. No probability is assigned."] };
}
