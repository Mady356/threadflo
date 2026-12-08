import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { dateAdd } from "../lib/intelligence/reports";
import { summarizeCommittedPoints } from "../lib/intelligence/product-stock/history";
import { projectAvailability } from "../lib/intelligence/product-stock/projection";
import { pilotEvaluation } from "./product-stock-pilot-evaluate";

const origin = "2026-12-07";
const point = (id: string, quantity: number, hour: string) => ({ id, available: quantity, coverage: "point" as const,
  observed_at: origin + `T${hour}:00:00Z`, known_at: origin + "T20:00:00Z" });
const history = summarizeCommittedPoints({ from: origin, to: dateAdd(origin, 1),
  samples: [point("opening", 4, "01"), point("commit-visible", 0, "06"), point("closing", 4, "16")],
  sales: new Map([[origin, { sold: 2, ids: ["line"] }]]), missingSaleDays: new Set([origin]) });
assert.equal(history[0].availability, "partial");
assert.equal(history[0].closingAvailable, null);
assert.equal(history[0].sold, null);
assert.equal(summarizeCommittedPoints({ from: origin, to: dateAdd(origin, 1), samples: [point("only", 5, "12")],
  sales: new Map(), missingSaleDays: new Set() })[0].availability, "unknown");
assert.deepEqual(summarizeCommittedPoints({ from: origin, to: dateAdd(origin, 1),
  samples: [{ ...point("older-v2", 0, "12"), coverage: "reconciled" }], sales: new Map(), missingSaleDays: new Set() }), []);
console.log("PASS native points never imply opening, closing or whole-day saleability; incomplete sales stay unknown");

const base = { origin, horizon: 3, opening: 7, demand: 6, range: [5,6] as const, incoming: [] };
const valid = projectAvailability({ ...base, commitments: [{ id: "reserved", quantity: 20, on: origin, alreadyReserved: true },
  { id: "unheld", quantity: 3, on: dateAdd(origin, 1), alreadyReserved: false }] });
assert.equal(valid.expected?.shortageOn, dateAdd(origin, 2));
assert.equal(valid.expected?.days[0].commitments, 0);
assert.equal(valid.expected?.days[1].reachesZero, true);
assert.equal(valid.expected?.days[1].unavailable, 0);
assert.equal(projectAvailability({ ...base, incoming: [{ id: "undated", quantity: 50, arrivesOn: null }] }).timing, "stock_only");
assert.equal(projectAvailability({ ...base, incoming: [{ id: "overdue", quantity: 50, arrivesOn: dateAdd(origin,-1) }] }).timing, "stock_only");
assert.equal(projectAvailability({ ...base, commitmentsComplete: false }).timing, "stock_only");
assert.equal(projectAvailability({ ...base, incoming: [{ id: "cancelled", quantity: 50, arrivesOn: null, certainty: "cancelled" }] }).timing, "covered");
assert.equal(projectAvailability({ ...base, opening: null }).timing, "unknown");
assert.equal(projectAvailability({ ...base, opening: 2, deliveryDays: [1,2,4] }).newPurchaseCanPrevent, false);
console.log("PASS dated commitments, no double debit for held quantities, zero versus unmet demand, uncertainty and late purchase");

const opaque = (value: string) => createHash("sha256").update(value).digest("hex");
const row = { source:"threadflo", mapped:true, exactKey:opaque("sample"), origin, horizon:2, issuedAt:origin+"T11:00:00Z", knownAt:origin+"T00:00:00Z",
  salesReconciled:true, commitmentsComplete:true, opening:8, demand:5, interval:[3,7], incoming:[], commitments:[],
  observed:[0,1].map(i => ({date:dateAdd(origin,i),availability:"available",sold:2,verifiedStockout:false})),
  review:{judgement:"useful",minutes:4} };
const manifest = { version:"product-stock-pilot-v1", classification:"synthetic", freezeAt:dateAdd(origin,3)+"T12:00:00Z", rows:[row] };
const result = pilotEvaluation(manifest);
assert.equal(result.forecast.mae,1);
assert.equal(result.stockout.commonEligible,1);
assert.equal(result.merchantReview.meanMinutes,4);
assert.throws(() => pilotEvaluation({ ...manifest, rows:[row,row] }), /Deduplicate/);
assert.throws(() => pilotEvaluation({ ...manifest, rows:[{ ...row, knownAt:dateAdd(origin,1)+"T10:00:00Z" }] }), /Invalid forecast/);
const partial = pilotEvaluation({ ...manifest, rows:[{ ...row, observed:row.observed.map(day=>({...day,availability:"partial",verifiedStockout:null})) }] });
assert.equal(partial.forecast.evaluated,0);
assert.equal(partial.stockout.commonEligible,0);
console.log("PASS offline evaluation coverage, fixed common cohort, exact horizons, incomplete observations and as-known-at boundary");
