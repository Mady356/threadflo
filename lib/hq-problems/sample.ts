import type { Detail, Problem, ProblemsView, ProofKind } from "./view";

/**
 * An invented bakery, for the local design preview and for tests. It is nothing to do with Threadflo's own problem tree:
 * that one holds what shops said, so it is kept in HQ's database and never in the code.
 */

type Line = Partial<Detail> & { id: string; name: string; agreed?: boolean };
const proof = (kind: ProofKind, who: string, words: string | null = null, link: string | null = null) => ({ id: kind, kind, who, words, link });

const lines: Line[] = [
  { id: "", name: "Running the bakery takes more hours than baking does.", happens: "An invented example. The real one is kept in HQ.", proposed: "A small bakery sells out of what people want by noon and throws the rest away at night.", agreed: true },
  { id: "1", name: "Bread is thrown away", happens: "What is left at closing time goes in the bin, and nobody counts it.", agreed: true },
  { id: "1.1", name: "We bake by guess", happens: "Each morning starts with yesterday’s numbers, if anyone remembers them." },
  { id: "1.1.1", name: "Nobody writes down what sold out", happens: "The shelf is empty by noon and the next day’s batch is the same size.", why: ["There is no time at the counter", "It is nobody’s job"],
    proof: [proof("told", "A baker in an invented town", "By the time I notice, the queue has gone."), proof("read", "An invented trade paper", "One loaf in six is never sold", "https://example.com/loaves")],
    costs: { text: "About one tray a day, in this example.", link: "https://example.com/trays" }, measure: "Days a week the shelf is empty before noon.", paid: { kind: "product", what: "An invented stock app", price: "₹500 a month", link: "https://example.com/app" }, parts: ["intelligence:reorder"] },
  { id: "1.1.2", name: "Rainy days look like any other day", proof: [proof("notes", "Our invented notes", "Half the buns were still there at six.")] },
  { id: "1.2", name: "Old stock hides at the back", happens: "New bags go in front of the old ones.", paid: { kind: "person", what: "A storeman", price: "₹9,000 a month, in this example", link: "https://example.com/pay" } },
  { id: "1.2.1", name: "Flour goes past its date", proof: [proof("read", "An invented survey", "Four in ten small bakeries find old flour", "https://example.com/flour")], paid: { kind: "product", what: "An invented label printer", price: null, link: null } },
  { id: "2", name: "Regulars stop coming", happens: "Someone who came every morning is gone, and nobody notices for a month." },
  { id: "2.1", name: "Orders get lost", happens: "Cakes are ordered on the phone, in person and by message, and live in three places." },
  { id: "2.1.1", name: "The order is on a paper bag", proof: [proof("notes", "Our invented notes")], agreed: true },
  { id: "2.1.2", name: "Nobody calls when a cake is ready" },
];

/** A stable id for each line of the example. */
export const sampleId = (number: string) => "5b3e0000-0000-4000-8000-" + (number ? number.replaceAll(".", "") : "").padStart(12, "0");

export const sampleProblems = (): Problem[] => lines.map(({ id, name, agreed, ...detail }) => ({
  happens: null, why: [], proof: [], costs: null, measure: null, paid: null, parts: [], note: null, proposed: null, ...detail,
  id: sampleId(id), version: 1, parent: id ? sampleId(id.split(".").slice(0, -1).join(".")) : null, position: id ? Number(id.split(".").at(-1)) : 1,
  name, suggested: !agreed, updatedBy: agreed ? "mady" : null, updatedAt: "2026-12-20T06:30:00.000Z",
}));
export const sampleView = (): ProblemsView => ({ state: "ready", sample: true, problems: sampleProblems() });
