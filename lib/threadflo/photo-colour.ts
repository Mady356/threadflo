import type { ClothingProfile } from "@/lib/smart-capture/generated/clothing-profile";

/** What the photo reader noted when it could not settle on one colour, best guess first. Staff see this note on the item too. */
const START = "Not sure. Could be: ";
export const couldBe = (values: string[]) => START + values.join(", ");
export const choicesIn = (note: string | null | undefined) => note?.startsWith(START) ? note.slice(START.length).split(", ").filter((v) => /^[a-z_]+$/.test(v)) : [];

export type PhotoColour = { sure: boolean; colours: string[] };
const NAMES: Record<string, string> = { gold_tone: "Gold", silver_tone: "Silver", copper_tone: "Copper" };
export const colourName = (value: string) => NAMES[value] ?? value.charAt(0).toUpperCase() + value.slice(1).replaceAll("_", " ");

/** What the newest reading of this photo says about one detail of the item's body: its values, best first, and whether the reader was sure. */
export function newestReading(profile: ClothingProfile, assetId: string, key: string): { sure: boolean; values: string[] } | null {
  const primary = profile.components.find((c) => c.role === "primary"); if (!primary) return null;
  const body = new Set(primary.region_slots.filter((r) => ["body", "front"].includes(r.kind)).map((r) => r.region_id));
  const runs = new Set(profile.analysis_runs.filter((r) => r.status === "completed" && r.asset_ids.includes(assetId)).map((r) => r.run_id));
  const read = profile.observations.filter((o) => o.attribute_key === key && o.availability === "value" && o.producer.kind === "model" && o.run_id && runs.has(o.run_id) &&
    o.target.component_id === primary.component_id && (o.target.region_id === null || body.has(o.target.region_id))).sort((a, b) => a.created_at.localeCompare(b.created_at)).at(-1);
  if (!read) return null;
  const listed = choicesIn(read.raw_text), values = (listed.length ? listed : [read.value].flat()).filter((v): v is string => typeof v === "string" && v !== "other");
  return values.length ? { sure: !listed.length && read.confidence_band !== "low", values } : null;
}
/** The newest reading of this photo's main colour, for staff to choose from. It never fills anything in or names stock by itself. */
export function photoColour(profile: ClothingProfile, assetId: string): PhotoColour | null {
  const read = newestReading(profile, assetId, "colour.primary");
  return read && { sure: read.sure, colours: read.values.map(colourName) };
}

/** Every main colour the photo reader can give, neighbours side by side, for staff to slide along. Values are the reader's own, so two people save the same name. */
export const COLOUR_LINE: ReadonlyArray<{ value: string; swatch: string; label?: string }> = [
  ["white", "#fafafa"], ["ivory", "#faf5e6"], ["beige", "#e1cdaa"], ["gold_tone", "#d4af37"], ["mustard", "#d2aa28"], ["yellow", "#f5d728"], ["peach", "#fabea0"], ["orange", "#f0781e"], ["copper_tone", "#b87333"],
  ["brown", "#784b28"], ["maroon", "#800020"], ["red", "#c81e28"], ["pink", "#f082aa"], ["lavender", "#beaae1"], ["purple", "#6e288c"], ["navy", "#141e5a"], ["blue", "#2850c8"], ["teal", "#008080"], ["green", "#28963c"],
  ["black", "#141414"], ["grey", "#808080"], ["silver_tone", "#bebec3"], ["multicolour", "linear-gradient(90deg,#c81e28,#f5d728,#28963c,#2850c8)", "Many"],
].map(([value, swatch, label]) => ({ value: colourName(value), swatch, label }));
/** Where a colour sits on the line, or -1 if it is not one of the reader's colours. */
export const placeOnLine = (colour: string) => COLOUR_LINE.findIndex((c) => c.value.toLowerCase() === colour.trim().toLowerCase());
