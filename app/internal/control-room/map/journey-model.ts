import { mapHref, mapRoute } from "@/lib/living-map/component-workspace";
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
