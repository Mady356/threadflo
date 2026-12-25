// How often the check is right, on replies written by somebody who had not seen it (fixtures/agents/online-agent/replies.json).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { problems } from "../../lib/online-agent/check";

const { told, replies } = JSON.parse(readFileSync("fixtures/agents/online-agent/replies.json", "utf8")) as { told: Record<string, string>; replies: [string, string, string, 0 | 1][] };
/** The least each set must score, in percent, a little under what it scored when it was written. */
const LEAST: Record<string, [honest: number, caught: number]> = { A: [98, 90] };
for (const [name, [honest, caught]] of Object.entries(LEAST)) test(`set ${name}: honest replies go out and made-up ones do not`, () => {
  const rows = replies.filter(([set]) => set.startsWith(`${name} `)), wrong: string[] = [], score = (ok: 0 | 1) => { const of = rows.filter((r) => r[3] === ok), right = of.filter(([set, asked, say]) => { const p = problems(say, { told: told[set], asked }), good = (p.length === 0) === (ok === 1); if (!good) wrong.push(`${ok ? `stopped for ${p}` : "let through"}: ${say}`); return good; }); return (100 * right.length) / of.length; };
  const got = [score(1), score(0)]; assert.ok(rows.length > 100); assert.ok(got[0] >= honest && got[1] >= caught, `honest ${got[0].toFixed(0)}%, caught ${got[1].toFixed(0)}%\n${wrong.join("\n")}`);
});
