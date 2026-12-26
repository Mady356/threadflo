import type { ClothingProfile } from "@/lib/smart-capture/generated/clothing-profile";

/** What the photo reader noted when it could not settle on one colour, best guess first. Staff see this note on the item too. */
const START = "Not sure. Could be: ";
export const couldBe = (values: string[]) => START + values.join(", ");
const choicesIn = (note: string | null | undefined) => note?.startsWith(START) ? note.slice(START.length).split(", ").filter((v) => /^[a-z_]+$/.test(v)) : [];

export type PhotoColour = { sure: boolean; colours: string[] };
const NAMES: Record<string, string> = { gold_tone: "Gold", silver_tone: "Silver", copper_tone: "Copper" };
export const colourName = (value: string) => NAMES[value] ?? value.charAt(0).toUpperCase() + value.slice(1).replaceAll("_", " ");

/** The newest reading of this photo's main colour, for staff to choose from. It never fills anything in or names stock by itself. */
export function photoColour(profile: ClothingProfile, assetId: string): PhotoColour | null {
  const primary = profile.components.find((c) => c.role === "primary"); if (!primary) return null;
  const body = new Set(primary.region_slots.filter((r) => ["body", "front"].includes(r.kind)).map((r) => r.region_id));
  const runs = new Set(profile.analysis_runs.filter((r) => r.status === "completed" && r.asset_ids.includes(assetId)).map((r) => r.run_id));
  const read = profile.observations.filter((o) => o.attribute_key === "colour.primary" && o.availability === "value" && o.producer.kind === "model" && o.run_id && runs.has(o.run_id) &&
    o.target.component_id === primary.component_id && (o.target.region_id === null || body.has(o.target.region_id))).sort((a, b) => a.created_at.localeCompare(b.created_at)).at(-1);
  if (!read || typeof read.value !== "string") return null;
  const listed = choicesIn(read.raw_text), colours = (listed.length ? listed : [read.value]).filter((v) => v !== "other").map(colourName);
  return colours.length ? { sure: !listed.length && read.confidence_band !== "low", colours } : null;
}
