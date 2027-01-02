import { mapHref, mapRoute } from "@/lib/living-map/component-workspace";
import { GRAPH_EDGES } from "@/lib/living-map/graph";
import { JOURNEYS, journeyByComponent, journeyParents, type Journey } from "@/lib/living-map/journeys";

// The five parts of the Map, in tab order. Keys are journey roots. The bare map
// route opens Today, so every part, including App, has a query of its own.
export const directories = {
  modules: { name: "App", initial: "purchase", query: "?directory=app" },
  intelligence: { name: "Intelligence", initial: "internal", query: "?directory=intelligence" },
  agents: { name: "Agents", initial: "whatsapp", query: "?directory=agents" },
  tech: { name: "Technologies", initial: "invoice", query: "?directory=models" },
  integrations: { name: "Integrations", initial: "zoho", query: "?directory=integrations" },
};
export const todayUrl = mapRoute + "?area=overview";
export const workUrl = mapRoute + "?area=work";
export const salesUrl = mapRoute + "?area=sales";
export const logisticsUrl = mapRoute + "?area=logistics";
export const researchUrl = mapRoute + "?area=research";
export const connectUrl = mapRoute + "?area=connect";
/** Problems: a tab of the Map, beside its parts (Figma page 13, frame 131). */
export const problemsUrl = mapRoute + "?area=problems";
export type MapDirectory = keyof typeof directories;
export const directoryKeys = Object.keys(directories) as MapDirectory[];
export function pathFor(id: string) {
  if (!JOURNEYS[id]) return [];
  const path: string[] = [];
  let current: string | undefined = id;
  while (current && !path.includes(current)) {
    path.unshift(current);
    current = journeyParents[current];
  }
  return path;
}
export const directoryFor = (id: string) => directoryKeys.find(k => k === pathFor(id)[0]) ?? "modules";
export const directoryUrl = (key: MapDirectory) => mapRoute + directories[key].query;
export const detailUrl = (item: Journey) => mapHref(item.componentId) + "&explore=1";
const branchUrl = (item: Journey) => directoryUrl(directoryFor(item.id)) + "&branch=" + encodeURIComponent(item.id);
// An item directly under a part stays on screen as its own branch, even with nothing inside it.
const standsAlone = (item: Journey) => item.kids.length > 0 || !journeyParents[journeyParents[item.id] ?? ""];
export function mapUrl(item: Journey): string {
  if (!journeyParents[item.id]) return directoryUrl(directoryFor(item.id));
  return item.kids.length ? branchUrl(item) : detailUrl(item);
}

export const backToMap = (componentId: string) => {
  const entry = journeyByComponent[componentId];
  if (!entry) return mapRoute + "?catalog=1";
  if (!journeyParents[entry.id]) return mapUrl(entry);
  return standsAlone(entry) ? branchUrl(entry) : mapUrl(JOURNEYS[journeyParents[entry.id]]);
};

// All cross-links open a canonical branch. URL selection never expands the user's grant.
export function journeyState(directory: string | null, selected: string | null) {
  const item = selected ? JOURNEYS[selected] : undefined;
  const group: MapDirectory = item ? directoryFor(item.id)
    : directory === "models" ? "tech" : directoryKeys.find(key => key === directory) ?? "modules";
  // Keep the parent branch on screen when the selected item is a terminal step.
  const branch = item && !standsAlone(item) ? JOURNEYS[journeyParents[item.id]] : item;
  const focus = branch && journeyParents[branch.id] ? branch : JOURNEYS[directories[group].initial];
  return { group, focus, parent: JOURNEYS[journeyParents[focus.id]] };
}

const singular: Record<MapDirectory, string> = { modules: "App", intelligence: "Intelligence", agents: "Agent", tech: "Technology", integrations: "Integration" };
// The part an item lives in. App items also name their module.
export function partLabel(item: Journey) {
  const [part, branch] = pathFor(item.id);
  const name = singular[directoryFor(item.id)];
  return part === "modules" && branch && branch !== item.id ? name + " · " + JOURNEYS[branch].name : name;
}

// [user, provider] pairs between map items. The graph decides first. A shortcut
// to an item in another branch then counts once: a technology or integration is
// used by what it points at, and anything else depends on what it points at.
const uses: [string, string][] = [];
const paired = (a: string, b: string) => uses.some(([x, y]) => (x === a && y === b) || (x === b && y === a));
for (const edge of GRAPH_EDGES) {
  const from = journeyByComponent[edge.from], to = journeyByComponent[edge.to];
  if (from && to && (edge.kind === "depends_on" || edge.kind === "reads_from") && !paired(from.id, to.id)) uses.push([from.id, to.id]);
}
for (const owner of Object.values(JOURNEYS)) {
  const provides = ["tech", "integrations"].includes(directoryFor(owner.id));
  for (const kid of owner.kids) {
    if (journeyParents[kid] === owner.id || !owner.componentId || paired(owner.id, kid)) continue;
    uses.push(provides ? [kid, owner.id] : [owner.id, kid]);
  }
}
// An item answers for everything inside it, so its steps' links count as its own.
export function dependencies(entry: Journey) {
  const own = (id: string) => pathFor(id).includes(entry.id);
  const outside = (id: string) => !own(id) && !pathFor(entry.id).includes(id);
  const pick = (ids: string[]) => Array.from(new Set(ids)).map(id => JOURNEYS[id]);
  return {
    dependsOn: pick(uses.filter(([user, provider]) => own(user) && outside(provider)).map(pair => pair[1])),
    usedBy: pick(uses.filter(([user, provider]) => own(provider) && outside(user)).map(pair => pair[0])),
  };
}
