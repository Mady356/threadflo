import { randomInt } from "node:crypto";

const invalidTime = "Time unavailable";
const referenceTime = new Intl.DateTimeFormat("en-GB", {
  dateStyle: "medium", timeStyle: "medium", timeZone: "UTC",
});
const expectedTime = input => `${referenceTime.format(new Date(input))} UTC`;
const caseOf = (input, expected) => ({ args: [input], expected });

function timeChecks() {
  const valid = ["2024-02-29T12:02:08.432Z", "2026-12-01T05:32:00+05:30", "2025-01-01T23:59:59Z", "2025-01-01T23:59:59.432001-06:00"];
  return [
    { id: "explicit-zone", cases: ["2026-12-01", "2026-12-01T09:30:00", "2026-12-01 09:30:00", ""].map(input => caseOf(input, invalidTime)) },
    { id: "valid-calendar", cases: ["2026-02-29T12:00:00Z", "2024-02-30T00:00:00+02:00", "2025-04-31T23:50:00Z", "2025-01-01T24:00:00Z", "2025-13-01T00:00:00Z", "bad"].map(input => caseOf(input, invalidTime)) },
    { id: "valid-utc", cases: valid.map(input => caseOf(input, expectedTime(input))) },
  ];
}

const make = graph => Object.entries(graph).map(([id, dependencies]) => ({ id, dependencies }));

function reverseReachableCycles(tasks) {
  const index = new Map(tasks.map(task => [task.id, task.dependencies]));
  return tasks.filter(task => {
    const queue = [...task.dependencies];
    const visited = new Set();
    for (let cursor = 0; cursor < queue.length; cursor++) {
      const next = queue[cursor];
      if (next === task.id) return true;
      if (visited.has(next)) continue;
      visited.add(next);
      queue.push(...(index.get(next) || []));
    }
    return false;
  }).map(task => task.id).sort();
}

function cycleChecks() {
  const nodes = make({ A: ["B", "C"], B: ["D"], C: ["D"], D: ["A"], E: ["E"], F: ["A"], G: ["missing"] });
  const generated = Array.from({ length: 10 }, () => {
    const ids = Array.from({ length: 8 }, (_, index) => `G${index}`);
    return ids.map(id => ({ id, dependencies: ids.filter(() => randomInt(6) === 0) }));
  });
  return [
    { id: "cycle-members", cases: [caseOf(nodes, ["A", "B", "C", "D", "E"]), ...generated.map(tasks => caseOf(tasks, reverseReachableCycles(tasks)))] },
    { id: "acyclic-excluded", cases: [caseOf(make({ A: ["B"], B: ["A"], X: ["A"], Y: ["missing"] }), ["A", "B"]), caseOf(make({ X: ["Y"], Y: ["missing"] }), [])] },
    { id: "stable-order", cases: [caseOf([...nodes].reverse(), ["A", "B", "C", "D", "E"]), caseOf([], [])] },
  ];
}

export function checksFor(profile) {
  if (profile === "evidence-time") return timeChecks();
  if (profile === "task-cycles") return cycleChecks();
  throw new Error("unknown_verifier");
}
