// Is Jev right when it is sure, and is the right colour among the choices staff get when it is not?
import type { JevScores } from "../../lib/server/photo-reading-jev";
import { valueOf } from "../../lib/threadflo/shop-colours";
import type { Answers } from "./judge";

export function sureness(people: Answers[], scores: Record<string, JevScores>, key = "colour.primary") {
  const rows = Object.entries(scores).flatMap(([file, s]) => { const truth = new Set(people.flatMap((p) => p[file]?.[key] ?? [])); return truth.size && s[key] ? [{ ...s[key], value: valueOf(s[key].value), choices: s[key].choices?.map(valueOf), truth }] : []; });
  const share = (part: number, of: number) => `${part} of ${of}${of ? ` (${Math.round((part / of) * 100)}%)` : ""}`;
  const right = (list: typeof rows) => list.filter((r) => r.truth.has(r.value)).length, asked = rows.filter((r) => r.choices);
  return ["", "How far Jev's score on main colour can be trusted", ...[0.5, 0.6, 0.7, 0.8, 0.9].map((c) => { const sure = rows.filter((r) => r.score >= c); return `  ${c} or more: right ${share(right(sure), sure.length)}`; }),
    `  Staff would be asked on ${share(asked.length, rows.length)}. The first choice is right on ${share(asked.filter((r) => r.truth.has(r.choices![0])).length, asked.length)}, and one of the choices on ${share(asked.filter((r) => r.choices!.some((c) => r.truth.has(c))).length, asked.length)}`].join("\n");
}
