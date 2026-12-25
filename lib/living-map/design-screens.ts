import screens from "./design-screens.json";
import { atlas, frameTitles, ROOT_ID } from "./atlas";
import { JOURNEYS, journeyByComponent, type Journey } from "./journeys";

/**
 * Which Map item a screen of the design prototype belongs to, so an item's page can follow a founder who clicks through
 * the prototype (docs/architecture/hq-one-hq.md, "An item's page"). Pure and safe in the browser.
 *
 * A screen is an item's own when the item names it as its frame; otherwise it belongs to the most specific item whose
 * record lists it; otherwise to the module whose approved section of the Threadflo design file holds it.
 * `design-screens.json` is that file's page 01 as read on 25 December 2026: the ids of the screens in each approved
 * section. A screen drawn later is simply not known until the list is read again.
 */
const modules: Record<string, string> = { purchase: "module:purchase", production: "module:production", sales: "module:sales", more: "module:more", bridge: "module:bridge" };
// A feature first: a workflow is what a founder calls a feature, a step is a part of one.
const rank = (id: string) => id.startsWith("workflow:") ? 0 : id.startsWith("step:") ? 1 : id.startsWith("module:") ? 2 : 3;
const better = (next: string, had: string | undefined) => !had || rank(next) < rank(had);
const known = (id: string) => id !== ROOT_ID && Boolean(journeyByComponent[id]);

const own = new Map<string, string>(), listed = new Map<string, string>(), section = new Map<string, string>();
for (const entry of Object.values(JOURNEYS)) {
  const frame = entry.frame?.replace("-", ":");
  if (frame && /^\d+:\d+$/.test(frame) && known(entry.componentId) && better(entry.componentId, own.get(frame))) own.set(frame, entry.componentId);
}
for (const [id, record] of Object.entries(atlas)) {
  if (known(id)) for (const frame of record.frames) if (better(id, listed.get(frame))) listed.set(frame, id);
}
for (const [key, ids] of Object.entries(screens as Record<string, string>)) {
  if (Object.hasOwn(modules, key)) for (const id of ids.split(" ")) section.set(id, modules[key]);
}

/** The Map item of a screen, by the id Figma gives ("2931:22227"), or null when HQ does not know the screen. */
export function screenItem(node: unknown): Journey | null {
  if (typeof node !== "string" || !/^\d+[:-]\d+$/.test(node)) return null;
  const id = node.replace("-", ":");
  const item = own.get(id) ?? listed.get(id) ?? section.get(id);
  return item ? journeyByComponent[item] ?? null : null;
}
/** Whether a screen is one of this item's own: its frame, or a frame its record lists. Such a screen needs no pointer elsewhere. */
export function screenBelongs(node: string, component: string) {
  const id = node.replace("-", ":");
  return journeyByComponent[component]?.frame?.replace("-", ":") === id || Boolean(atlas[component]?.frames.includes(id));
}
/** The screen's name where the Map has one. */
export const screenTitle = (node: string) => frameTitles[node.replace("-", ":")] ?? null;
export const screenCount = () => section.size;
