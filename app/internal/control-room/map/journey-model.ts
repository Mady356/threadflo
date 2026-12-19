import { mapHref, mapRoute } from "@/lib/living-map/component-workspace";
import { JOURNEYS, journeyByComponent, journeyParents, type Journey } from "@/lib/living-map/journeys";

export const directories = {
  modules: { name: "Modules", initial: "purchase", query: "" },
  agents: { name: "Agents", initial: "whatsapp", query: "?directory=agents" },
  tech: { name: "Technologies", initial: "invoice", query: "?directory=models" },
};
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
export function mapUrl(item: Journey): string {
  const group = directoryFor(item.id);
  if (!journeyParents[item.id]) return directoryUrl(group);
  if (!item.kids.length) return detailUrl(item);
  return directoryUrl(group) + (group === "modules" ? "?" : "&") + "branch=" + encodeURIComponent(item.id);
}

export const backToMap = (componentId: string) => {
  const entry = journeyByComponent[componentId];
  if (!entry) return mapRoute + "?catalog=1";
  return mapUrl(entry.kids.length ? entry : JOURNEYS[journeyParents[entry.id]]);
};

// All cross-links open a canonical branch. URL selection never expands the user's grant.
export function journeyState(directory: string | null, selected: string | null) {
  const item = selected ? JOURNEYS[selected] : undefined;
  const group: MapDirectory = item ? directoryFor(item.id)
    : directory === "agents" ? "agents" : directory === "models" ? "tech" : "modules";
  // Keep the parent branch on screen when the selected item is a terminal step.
  const branch = item && !item.kids.length ? JOURNEYS[journeyParents[item.id]] : item;
  const focus = branch && journeyParents[branch.id] ? branch : JOURNEYS[directories[group].initial];
  return { group, focus, parent: JOURNEYS[journeyParents[focus.id]] };
}
