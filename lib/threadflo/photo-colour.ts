import type { ClothingProfile } from "@/lib/smart-capture/generated/clothing-profile";
import { inShopWords, knownColour } from "./shop-colours";

/** What the photo reader noted about a colour: a short list, best guess first, or the shop's own word for it. Staff see this note on the item too. */
const START = "Not sure. Could be: ", SURE = "Looks like: ";
export const couldBe = (values: string[]) => START + values.join(", ");
export const looksLike = (value: string) => SURE + value;
const after = (start: string, note: string | null | undefined) => note?.startsWith(start) ? note.slice(start.length).split(", ").filter((v) => /^[a-z_]+$/.test(v) || knownColour(v)) : [];
export const choicesIn = (note: string | null | undefined) => after(START, note);

export type PhotoColour = { sure: boolean; colours: string[] };

/** What the newest reading of this photo says about one detail of the item's body: its values, best first, and whether the reader was sure. */
export function newestReading(profile: ClothingProfile, assetId: string, key: string): { sure: boolean; values: string[] } | null {
  const primary = profile.components.find((c) => c.role === "primary"); if (!primary) return null;
  const body = new Set(primary.region_slots.filter((r) => ["body", "front"].includes(r.kind)).map((r) => r.region_id));
  const runs = new Set(profile.analysis_runs.filter((r) => r.status === "completed" && r.asset_ids.includes(assetId)).map((r) => r.run_id));
  const read = profile.observations.filter((o) => o.attribute_key === key && o.availability === "value" && o.producer.kind === "model" && o.run_id && runs.has(o.run_id) &&
    o.target.component_id === primary.component_id && (o.target.region_id === null || body.has(o.target.region_id))).sort((a, b) => a.created_at.localeCompare(b.created_at)).at(-1);
  if (!read) return null;
  const listed = choicesIn(read.raw_text), word = after(SURE, read.raw_text), values = (listed.length ? listed : word.length ? word : [read.value].flat()).filter((v): v is string => typeof v === "string" && v !== "other");
  return values.length ? { sure: !listed.length && read.confidence_band !== "low", values } : null;
}
/** The newest reading of this photo's main colour, for staff to choose from. It never fills anything in or names stock by itself. */
export function photoColour(profile: ClothingProfile, assetId: string, words?: string[] | null): PhotoColour | null {
  const read = newestReading(profile, assetId, "colour.primary");
  return read && { sure: read.sure, colours: read.values.map((value) => inShopWords(value, words)) };
}
