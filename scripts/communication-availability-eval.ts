/** Run from the repository root with node --import tsx scripts/communication-availability-eval.ts */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { CommunicationEngine } from "@/lib/communication-lab/engine";
import { LAB_NOW, SYNTHETIC_RECORDS } from "@/lib/communication-lab/fixtures";
import { feed, LAB_MERCHANT } from "@/lib/communication-lab/lab";
import { generateInsights } from "@/lib/communication-lab/intelligence";
import { SimulatedProvider, type SimEvent } from "@/lib/communication-lab/providers/simulated";

type Expected = "available" | "unavailable" | "unconfirmed";
type Outcome = "closed" | "stockout" | "open";
type Example = { id: string; item: string; reply: string; expected: Expected; reason: string };
const expectedOutcome: Record<Expected, Outcome> = { available: "closed", unavailable: "stockout", unconfirmed: "open" };

async function score(example: Example): Promise<Outcome> {
  const engine = new CommunicationEngine();
  const provider = new SimulatedProvider("simulated_linked_device", { sequences: false });
  const account = await engine.addAccount({
    merchantId: LAB_MERCHANT, providerKind: "simulated_linked_device", label: "eval", purpose: "synthetic",
    consent: { grantedBy: "synthetic", grantedAt: LAB_NOW, scope: "synthetic" },
  }, provider);
  const customer = { id: "customer", phone: "919876500077", name: "Customer" };
  const shop = { id: "shop", phone: "919876500001", name: "Shop" };
  const chat = { id: "eval-chat", kind: "direct" as const, title: "Customer", phone: customer.phone };
  const question: SimEvent = {
    kind: "message", id: "q", chat, from: customer, at: new Date(Date.parse(LAB_NOW) - 60_000).toISOString(),
    text: "Do you have the " + example.item + "?",
  };
  const reply: SimEvent = { kind: "message", id: "a", chat, from: shop, fromBusiness: true, at: LAB_NOW, text: example.reply, replyTo: "q" };
  function availabilityRows() {
    return generateInsights(engine, LAB_MERCHANT, SYNTHETIC_RECORDS, LAB_NOW).insights
      .filter(row => row.kind === "availability_unconfirmed" || row.kind === "unmet_demand");
  }
  feed(engine, provider, LAB_MERCHANT, account.id, [question]);
  const initial = availabilityRows();
  assert.deepEqual(initial.map(row => row.kind), ["availability_unconfirmed"], example.id + ": inquiry was never open");
  const questionId = initial[0].evidence[0].messageId;
  feed(engine, provider, LAB_MERCHANT, account.id, [reply]);
  assert.equal(engine.messages.size, 2, example.id + ": reply ingestion failed");
  const rows = availabilityRows();
  if (rows.length === 0) return "closed"; // Existing lab emits no affirmative inventory record.
  assert.equal(rows.length, 1, example.id + ": conflicting or duplicate outcomes");
  assert.equal(rows[0].evidence[0].messageId, questionId);
  if (rows[0].kind === "availability_unconfirmed") return "open";
  assert.deepEqual(rows[0].evidence.map(e => engine.messages.get(e.messageId)?.providerMessageId), ["q", "a"]);
  return "stockout";
}

async function main() {
  const split = process.argv[2] ?? "development";
  assert.ok(split === "development" || split === "holdout", "Choose development or holdout");
  const input = readFileSync("scripts/fixtures/communication-availability/" + split + ".jsonl", "utf8");
  const cases: Example[] = input.trim().split("\n").map(line => JSON.parse(line));
  assert.equal(new Set(cases.map(c => c.id)).size, cases.length);
  const matrix = {
    available: { closed: 0, stockout: 0, open: 0 },
    unavailable: { closed: 0, stockout: 0, open: 0 },
    unconfirmed: { closed: 0, stockout: 0, open: 0 },
  };
  for (const example of cases) {
    const actual = await score(example);
    matrix[example.expected][actual]++;
    console.log([example.id, example.expected, actual, expectedOutcome[example.expected] === actual ? "ok" : "miss"].join("\t"));
  }
  console.log(JSON.stringify({ split, n: cases.length, matrix }, null, 2));
}
void main().catch(err => { console.error(err); process.exitCode = 1; });
