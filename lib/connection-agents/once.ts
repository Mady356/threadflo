/**
 * Said once. Several agents can speak of one order or of one parcel on the same screen. Here their lines are put together, so
 * that an order stands in one group under Sent, and its parcel is told of in one block on its own page. Pure.
 */
import type { AgentLine } from "./lines";
import { mostUrgentFirst } from "./foot";

/**
 * Online orders: each order in one group only, the first of those it was found in (the lines come most urgent first). A counted heading
 * says how many rows are left, and a group left with none goes. A row that is not about one order stays where it is.
 * Two parcels of one order that are in the same trouble stay two rows of the same group.
 */
export function oneGroupEach(lines: AgentLine[]): AgentLine[] {
  const placed = new Map<string, number>();
  return lines.flatMap((line, at): AgentLine[] => {
    if (line.kind !== "group") return [line];
    const { counted, first, all, rows, ...group } = line;
    const left = rows.filter(row => {
      if (!row.order) return true;
      const key = `${line.view} ${row.order}`;
      if (!placed.has(key)) placed.set(key, at);
      return placed.get(key) === at;
    }).map(row => { const shown = { ...row }; delete shown.order; return shown; });
    if (!left.length) return [];
    const cut = first !== undefined && all && left.length > first ? [...left.slice(0, first), { title: "See all", detail: `${left.length - first} more`, href: all }] : left;
    return [{ ...group, heading: counted ? `${left.length} ${line.heading}` : line.heading, rows: cut }];
  });
}

type Block = Extract<AgentLine, { kind: "values" }>;
const WHERE = "orders-need-you";
const tellsOfParcel = (line: AgentLine): line is Block => line.kind === "values" && Boolean(line.parcel);
function joined(blocks: Block[]): AgentLine {
  const sorted = [...blocks].sort(mostUrgentFirst), where = blocks.find(block => block.agent === WHERE), note = sorted.find(block => block.note)?.note;
  const line = (block: Block, values: Block["values"]): AgentLine => ({ agent: block.agent, kind: "values", heading: block.heading, values, ...(note && { note }) });
  if (!where) return line(sorted[0], sorted.flatMap(block => block.values));
  // After "Sent", and in place of the one row that says where this same parcel is. What is known of another parcel takes no row away.
  const others = sorted.filter(block => block !== where), { of, state } = where.parcel!, at = where.values.findIndex(([label]) => label === state), sent = where.values.findIndex(([label]) => label === "Sent" || label === "Booked");
  const told = at >= 0 && others.some(block => of !== undefined && block.parcel!.of === of), cut = (told ? at : Math.max(at, sent)) + (told ? 0 : 1);
  return line(where, [...where.values.slice(0, cut), ...others.flatMap(block => block.parcel!.inside ?? block.values), ...where.values.slice(told ? cut + 1 : cut)]);
}
/**
 * An online order: one block about its parcel, with one grey note, that of the most urgent agent in it. While "Where it is" is there, all
 * the others go inside it. Without it, those under the same heading are one. A row such as "Waybill · Add" stands right after the block.
 */
export function oneParcel(lines: AgentLine[]): AgentLine[] {
  const blocks = lines.filter(tellsOfParcel), where = blocks.some(block => block.agent === WHERE), key = (block: Block) => where ? "" : block.heading, done = new Set<string>();
  const inside = new Set(where ? blocks.filter(block => block.agent !== WHERE).map(block => block.agent) : []), rows = lines.filter(line => line.kind === "row" && inside.has(line.agent));
  return lines.flatMap((line): AgentLine[] => {
    if (rows.includes(line)) return [];
    if (!tellsOfParcel(line)) return [line];
    if (done.has(key(line))) return [];
    done.add(key(line));
    return [joined(blocks.filter(block => key(block) === key(line))), ...(where ? rows : [])];
  });
}
