/** Offline held-out evaluation. Run against an already authorized, minimized local export. */
import { createHash } from "node:crypto";
import { readFile, stat } from "node:fs/promises";
import { resolve } from "node:path";
import { dateAdd } from "../lib/intelligence/reports";
import { overdueOutboundQuantity, projectAvailability, stockoutEvaluation, type Arrival, type Commitment, type StockoutTrial } from "../lib/intelligence/product-stock/projection";

type Row = {
  source: "threadflo" | "shopify" | "mixed"; mapped: boolean; exactKey: string;
  origin: string; horizon: number; issuedAt: string; knownAt: string; salesReconciled: boolean; commitmentsComplete: boolean;
  opening: number | null; demand: number | null; interval: [number, number] | null; incoming: Arrival[] | null;
  commitments: Commitment[]; observed: { date: string; availability: "available" | "unavailable" | "partial" | "unknown";
    sold: number | null; verifiedStockout: boolean | null }[];
  review?: { minutes: number; judgement: "useful" | "needs_evidence" | "incorrect" };
};
const finite = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x) && x >= 0 && x <= 1e9;
const isoDate = (x: unknown): x is string => typeof x === "string" && /^\d{4}-\d\d-\d\d$/.test(x) &&
  Number.isFinite(Date.parse(x)) && new Date(x).toISOString().slice(0, 10) === x;
const isoTime = (x: unknown): x is string => typeof x === "string" && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/.test(x) && Number.isFinite(Date.parse(x));
const object = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === "object" && !Array.isArray(value);
const only = (value: Record<string, unknown>, fields: string[]) => Object.keys(value).every(key => fields.includes(key));
const opaque = (value: unknown): value is string => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
const nullableNumber = (value: unknown) => value === null || finite(value);
const mean = (rows: number[]) => rows.length ? rows.reduce((a, b) => a + b, 0) / rows.length : null;

function parseRow(value: unknown): Row {
  if (!object(value) || !only(value, ["source","mapped","exactKey","origin","horizon","issuedAt","knownAt","salesReconciled","commitmentsComplete","opening","demand","interval","incoming","commitments","observed","review"]))
    throw new Error("Row does not match the minimized evaluation schema.");
  const { source, origin, horizon, issuedAt, knownAt } = value;
  if (!["threadflo","shopify","mixed"].includes(String(source)) || !opaque(value.exactKey) || !isoDate(origin) || !isoTime(issuedAt) || issuedAt.slice(0, 10) !== origin || !isoTime(knownAt) || Date.parse(knownAt) > Date.parse(issuedAt) ||
      !Number.isInteger(horizon) || Number(horizon) < 1 || Number(horizon) > 30 ||
      !["mapped","salesReconciled","commitmentsComplete"].every(key => typeof value[key] === "boolean") ||
      !nullableNumber(value.opening) || !nullableNumber(value.demand) ||
      !(value.interval === null || Array.isArray(value.interval) && value.interval.length === 2 && value.interval.every(finite) && value.interval[0] <= value.interval[1]))
    throw new Error("Invalid forecast origin, scope, eligibility or numeric fields.");
  if (!(value.incoming === null || Array.isArray(value.incoming) && value.incoming.length <= 100 && value.incoming.every(lot =>
    object(lot) && only(lot, ["id","quantity","arrivesOn","latestOn","certainty"]) && opaque(lot.id) && finite(lot.quantity) &&
    (lot.arrivesOn === null || isoDate(lot.arrivesOn)) && (lot.latestOn === undefined || lot.latestOn === null || isoDate(lot.latestOn)) &&
    (lot.certainty === undefined || ["confirmed","expected","planned","cancelled"].includes(String(lot.certainty))))) ||
    !Array.isArray(value.commitments) || value.commitments.length > 200 || !value.commitments.every(lot =>
      object(lot) && only(lot, ["id","quantity","on","alreadyReserved"]) && opaque(lot.id) && finite(lot.quantity) && isoDate(lot.on) &&
      typeof lot.alreadyReserved === "boolean"))
    throw new Error("Invalid dated arrival or order commitment.");
  if (!Array.isArray(value.observed) || value.observed.length !== horizon || !value.observed.every((day, index) => object(day) &&
    only(day, ["date","availability","sold","verifiedStockout"]) && day.date === dateAdd(origin, index) &&
    ["available","unavailable","partial","unknown"].includes(String(day.availability)) && nullableNumber(day.sold) &&
    (day.verifiedStockout === null || typeof day.verifiedStockout === "boolean") &&
    (day.availability !== "unknown" || day.verifiedStockout === null) &&
    (day.availability !== "available" || day.verifiedStockout !== true) &&
    (day.availability !== "unavailable" || day.verifiedStockout !== false)))
    throw new Error("Supply exactly one adjudicated outcome row per original forecast day.");
  if (value.review !== undefined && (!object(value.review) || !only(value.review, ["minutes","judgement"]) || !finite(value.review.minutes) ||
      !["useful","needs_evidence","incorrect"].includes(String(value.review.judgement)))) throw new Error("Invalid merchant review observation.");
  if ([value.incoming ?? [], value.commitments].some(lots => new Set((lots as { id: string }[]).map(lot => lot.id)).size !== (lots as unknown[]).length))
    throw new Error("A forecast scope has duplicate commitment identities.");
  return value as unknown as Row;
}

export function pilotEvaluation(value: unknown) {
  if (!object(value) || !only(value, ["version","classification","freezeAt","rows"]) || value.version !== "product-stock-pilot-v1" ||
      !["authorized_merchant_export","synthetic"].includes(String(value.classification)) || !isoTime(value.freezeAt) ||
      !Array.isArray(value.rows) || !value.rows.length || value.rows.length > 50_000) throw new Error("Supply a versioned and frozen evaluation bundle.");
  const rows = value.rows.map(parseRow);
  if (new Set(rows.map(row => JSON.stringify([row.exactKey,row.origin,row.horizon]))).size !== rows.length)
    throw new Error("Deduplicate exact scopes and forecast origins before evaluation.");
  const latestOutcomeDay = value.freezeAt.slice(0, 10);
  if (rows.some(row => dateAdd(row.origin, row.horizon) > latestOutcomeDay))
    throw new Error("The frozen bundle includes an unsettled forecast horizon.");
  const errors: number[] = [];
  const intervals: boolean[] = [];
  const stock: StockoutTrial[] = [];
  const common: StockoutTrial[] = [];
  const origins = new Map<string, string>();
  let overlapExcluded = 0, evaluatedDays = 0, availableDays = 0, eligible = 0, completeSupplyAndDemandCommitments = 0;
  const reviews = { useful: 0, needs_evidence: 0, incorrect: 0 };
  const minutes: number[] = [];
  for (const row of [...rows].sort((a, b) => a.origin.localeCompare(b.origin) || a.horizon - b.horizon)) {
    if (row.review) { reviews[row.review.judgement]++; minutes.push(row.review.minutes); }
    evaluatedDays += row.observed.length;
    availableDays += row.observed.filter(day => day.availability === "available" || day.availability === "unavailable").length;
    const { demand } = row;
    const evidence = { origin: row.origin, horizon: row.horizon, opening: row.opening, demand, range: row.interval,
      incoming: row.incoming, commitments: row.commitments, commitmentsComplete: row.commitmentsComplete };
    const overdue = overdueOutboundQuantity(evidence) > 0;
    const commitmentsComplete = row.commitmentsComplete && projectAvailability(evidence).complete;
    if (commitmentsComplete) completeSupplyAndDemandCommitments++;
    const canScore = row.mapped && row.salesReconciled && !overdue;
    const forecastEligible = canScore && demand !== null;
    if (forecastEligible) eligible++;
    if (row.origin < (origins.get(row.exactKey) ?? "")) { overlapExcluded++; continue; }
    origins.set(row.exactKey, dateAdd(row.origin, row.horizon));
    if (forecastEligible && row.observed.every(day => day.availability === "available" && day.sold !== null)) {
      const actual = row.observed.reduce((total, day) => total + day.sold!, 0);
      errors.push(demand - actual);
      if (row.interval) intervals.push(actual >= row.interval[0] && actual <= row.interval[1]);
    }
    const trial = { evidence, complete: canScore && row.observed.every(day => day.verifiedStockout !== null),
      observedOn: row.observed.find(day => day.verifiedStockout === true)?.date ?? null };
    stock.push(trial);
    if (trial.complete && commitmentsComplete && row.opening !== null && demand !== null) common.push(trial);
  }
  return { classification: value.classification, freezeAt: value.freezeAt, windows: rows.length, overlapExcluded,
    sources: Object.fromEntries(["threadflo","shopify","mixed"].map(source => [source, rows.filter(row => row.source === source).length])),
    coverage: { mapped: rows.filter(row => row.mapped).length, salesReconciled: rows.filter(row => row.salesReconciled).length,
      completeSupplyAndDemandCommitments, wholeDayAvailability: { evidenced: availableDays, total: evaluatedDays },
      forecastEligible: eligible, forecastAbstention: rows.length - eligible },
    forecast: { evaluated: errors.length, mae: mean(errors.map(Math.abs)), signedBias: mean(errors),
      intervalWindows: intervals.length, empiricalCoverage: mean(intervals.map(Number)) },
    stockout: { commonEligible: common.length, common: stockoutEvaluation(common), includingAbstention: stockoutEvaluation(stock) },
    merchantReview: { ...reviews, total: minutes.length, meanMinutes: mean(minutes) } };
}

async function main(file: string) {
  const path = resolve(file);
  if ((await stat(path)).size > 20 * 1024 * 1024) throw new Error("Use a bounded export of at most 20 MiB.");
  const bytes = await readFile(path);
  const result = pilotEvaluation(JSON.parse(bytes.toString("utf8")));
  console.log(JSON.stringify({ sha256: createHash("sha256").update(bytes).digest("hex"), ...result }, null, 2));
}
if (process.argv[1]?.endsWith("/product-stock-pilot-evaluate.ts")) {
  if (process.argv.length !== 3) { console.error("Usage: node --import tsx scripts/product-stock-pilot-evaluate.ts <authorized-local-bundle.json>"); process.exitCode = 1; }
  else void main(process.argv[2]).catch(error => { console.error(error instanceof SyntaxError ? "Invalid JSON evaluation bundle." : error.message); process.exitCode = 1; });
}
