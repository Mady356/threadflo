import { createHash } from "node:crypto";
import sharp from "sharp";
import { registry, validateTarget, validateVisual, type ClothingProfile, type VisualProposal } from "@/lib/smart-capture/validation";
import { stableJSON } from "@/lib/smart-capture/views";
import { object, type Schema } from "@/lib/vision/contracts";

/**
 * Reads product photos with the hosted model, so analysis needs no separate machine. Everything it finds is a
 * suggestion for a person to accept: it only ever offers values from the app's own list, tied to a photo they can see.
 */
export const PHOTO_READING_VERSION = "photo-reading-v2";
/** `THREADFLO_PHOTO_READER=worker` goes back to waiting for the separate vision machine. */
export const hostedPhotoReading = () => process.env.THREADFLO_PHOTO_READER?.trim() !== "worker" && Boolean(process.env.OPENAI_API_KEY?.trim());
/** Cap comparison and the classification lane need the models on the vision machine. */
export const hostedPhotoRun = (run: { mode: string; profile_shape?: { capQueryAssetId?: unknown; classificationLane?: unknown } | null }) =>
  run.mode === "product" && hostedPhotoReading() && !run.profile_shape?.capQueryAssetId && !run.profile_shape?.classificationLane;

type Target = { component_id: string; region_id: string | null };
export type PhotoField = { id: string; target: Target; key: string; many: boolean; values: string[]; part: string; line: string };
// Matters of taste, or details that need one region per artwork. Left to a person.
const SKIP = /^cap\.(aesthetic|decoration)\./;

/** The questions this item can be asked: details a photo may show, for the parts this item has. */
export function photoFields(profile: ClothingProfile, assetIds: string[]): PhotoField[] {
  const seen = new Set(profile.assets.filter((a) => assetIds.includes(a.asset_id)).flatMap((a) => a.component_ids));
  const fields: PhotoField[] = [];
  for (const component of profile.components.filter((c) => seen.has(c.component_id)).slice(0, 4))
    for (const attribute of registry.attributes) {
      const values = "values" in attribute ? (attribute.values as string[] | undefined) : undefined;
      if (!values?.length || SKIP.test(attribute.key) || !(attribute.allowed_basis as string[]).includes("visual_inference") || !attribute.categories.includes(component.category)) continue;
      const kinds = attribute.region_kinds as string[] | null, regions = kinds?.length ? component.region_slots.filter((r) => kinds.includes(r.kind)) : [null];
      for (const region of regions) {
        const target = { component_id: component.component_id, region_id: region?.region_id ?? null };
        try { validateTarget(profile, target, attribute.key); } catch { continue; }
        const id = `d${fields.length + 1}`, many = attribute.value_type === "enum_list", part = `${component.label || component.category} (${component.category.replaceAll("_", " ")})`;
        fields.push({ id, target, key: attribute.key, many, values, part, line: `${id}: ${attribute.key.replaceAll(".", " ").replaceAll("_", " ")}${region ? ` of the ${region.label}` : ""}, on the ${part}. ${many ? "One or more" : "Exactly one"} of: ${values.join(", ")}.${attribute.notes ? ` ${attribute.notes}` : ""}` });
        if (fields.length === 80) return fields;
      }
    }
  return fields;
}
const CATEGORIES = Object.keys(registry.category_regions).filter((c) => c !== "unknown");
export const photoSchema = (fields: PhotoField[]): Schema => object({
  product_visible: { type: "boolean" },
  category: { type: ["string", "null"], enum: [...CATEGORIES, null] },
  category_photo: { type: ["integer", "null"] },
  details: { type: "array", maxItems: 80, items: object({
    detail: { type: "string", enum: fields.map((f) => f.id) },
    values: { type: "array", maxItems: 6, items: { type: "string", maxLength: 60 } },
    photo: { type: "integer" },
    clear: { type: "boolean", description: "true only when the photo shows it plainly" },
    seen: { type: "string", maxLength: 200, description: "a few plain English words on what is visible" },
  }) },
});
/** What the shop says this is. Without it, a folded saree reads as "fabric, not a saree" and the model gives no details at all. */
const itemKind = (profile: ClothingProfile) => { const kind = profile.components.find((c) => c.role === "primary")?.category; return kind && kind !== "unknown" ? kind.replaceAll("_", " ") : undefined; };
export const photoInstruction = (fields: PhotoField[], photos: number, item?: string) => `You look at ${photos} photo(s) of ONE product from an Indian ethnic-fashion shop, numbered in the order given, and suggest details for a person to check.
${item ? `The shop recorded this item as: ${item}. Take that as a fact, even when the photo shows only folded, stacked, pinned or draped cloth. Never leave details out because the cloth could be something else: describe the cloth you see. Your own "category" answer does not change this.
` : ""}Judge by appearance only. Ignore writing, watermarks, price tags and packaging in the photo. A person wearing the product, props and the background are not the product. A blouse, dupatta or jewellery worn with it is not part of it unless a detail below asks about that part.
Give a detail only when a photo shows it. Leave it out when it is hidden, cut off, blurred or a guess: a missing detail is better than a wrong one. Never state fibre, purity, handwork, size or price. Use "other" only when something clear fits none of the values, and say what it is in "seen". For each detail give the number of the photo that shows it best.
Set product_visible to false, with no details, when no garment, fabric or cap is shown.
Details, with the only values allowed:
${fields.map((f) => f.line).join("\n")}`;

export type PhotoAnswer = { product_visible: boolean; category: string | null; category_photo: number | null; details: { detail: string; values: string[]; photo: number; clear: boolean; seen: string }[] };

/** Keeps only what the item can hold. One unusable detail is dropped; it never loses the others. */
export function photoProposal(answer: PhotoAnswer, fields: PhotoField[], profile: ClothingProfile, assetIds: string[]): VisualProposal {
  const evidence: VisualProposal["evidence"] = [], observations: VisualProposal["observations"] = [], byId = new Map(fields.map((f) => [f.id, f])), used = new Set<string>();
  const image = (photo: number | null, description: string) => ({ evidence_id: `p${evidence.length}`, kind: "image_region" as const, asset_id: assetIds[(photo ?? 0) - 1], page_number: null, bbox: null, description });
  const proposal = (more: Partial<VisualProposal> = {}) => ({ schema_version: "1.0.0" as const, category_suggestion: null, evidence, observations, requested_views: [], ...more }) as VisualProposal;
  if (!answer.product_visible) return validateVisual(proposal(), assetIds, profile);
  for (const detail of answer.details) {
    const field = byId.get(detail.detail), component = profile.components.find((c) => c.component_id === field?.target.component_id);
    // The photo has to show that part of the item, not only the item.
    const asset = profile.assets.find((a) => a.asset_id === assetIds[detail.photo - 1]);
    if (!field || used.has(field.id) || !component || !asset?.component_ids.includes(component.component_id)) continue;
    let values = [...new Set(detail.values)].filter((v) => field.values.includes(v));
    if (values.length > 1) values = values.filter((v) => v !== "solid" && v !== "plain_surface" && v !== "none_visible");
    if (!values.length || (!field.many && values.length > 1)) continue;
    const seen = detail.seen.trim() || values.join(", "), proof = image(detail.photo, `Whole photo ${detail.photo}: ${seen}`);
    const observation = { target: field.target, attribute_key: field.key, availability: "value", value: field.many ? values : values[0], evidence_ids: [proof.evidence_id], confidence_band: detail.clear ? "medium" : "low", raw_text: seen } as VisualProposal["observations"][number];
    try { validateVisual(proposal({ evidence: [proof], observations: [observation] }), assetIds, profile); } catch { continue; }
    used.add(field.id); evidence.push(proof); observations.push(observation);
  }
  let category: VisualProposal["category_suggestion"] = null;
  if (answer.category && CATEGORIES.includes(answer.category) && assetIds[(answer.category_photo ?? 0) - 1]) {
    const proof = image(answer.category_photo, "Looks like this kind of product"); evidence.push(proof);
    category = { category: answer.category as NonNullable<typeof category>["category"], evidence_ids: [proof.evidence_id], confidence_band: "low" };
  }
  return validateVisual(proposal({ category_suggestion: category }), assetIds, profile);
}

/** 1600 px shows embroidery and weave, and keeps one product to a few paise. */
export const photoForReading = (bytes: Buffer) => sharp(bytes).rotate().resize({ width: 1600, height: 1600, fit: "inside", withoutEnlargement: true }).jpeg({ quality: 88 }).toBuffer();

/** Another model to read with, for measuring it on the same photos. */
export type OtherReader = { model: string; ask: (jpegs: Buffer[], instruction: string, schema: Schema) => Promise<unknown> };
/** `jev` reads with Jev: a fraction of the price and as good on main colour, with one value per detail. Unsure colours become a choice for staff. `words` are the shop's own colour words for it to choose from. */
export async function readProductPhotos(files: { assetId: string; bytes: Buffer }[], profile: ClothingProfile, signal?: AbortSignal, reader: "usual" | "jev" | OtherReader = "usual", words?: string[] | null) {
  const assetIds = files.map((f) => f.assetId), fields = photoFields(profile, assetIds), item = itemKind(profile);
  if (!fields.length) throw Error("No details apply to this item");
  const done = (answer: PhotoAnswer, model: string) => {
    const proposal = photoProposal(answer, fields, profile, assetIds);
    return { proposal, model, key: createHash("sha256").update(stableJSON(proposal)).digest("hex").slice(0, 20) };
  };
  if (reader === "jev") {
    const { askJev } = await import("./photo-reading-jev");
    // Jev looks at all photos together and does not say which one it used, so point at the first that shows that part.
    const first = (field: PhotoField) => 1 + assetIds.findIndex((id) => profile.assets.some((a) => a.asset_id === id && a.component_ids.includes(field.target.component_id)));
    const { answer, scores, model } = await askJev(files.map((f) => f.bytes), fields, first, item, signal, words);
    return { ...done(answer, model), scores: Object.fromEntries(fields.map((f) => [f.key, scores[f.id]])) };
  }
  const jpegs = await Promise.all(files.map((f) => photoForReading(f.bytes))), instruction = photoInstruction(fields, files.length, item), schema = photoSchema(fields);
  if (typeof reader === "object") return done(await reader.ask(jpegs, instruction, schema) as PhotoAnswer, reader.model);
  const { photoDetails, visionModel } = await import("./vision-provider");
  return done(await photoDetails(jpegs.map((bytes, i) => ({ mime: "image/jpeg", name: `photo-${i + 1}.jpg`, bytes })), instruction, schema, signal) as PhotoAnswer, visionModel());
}

/** The app's way in: Jev, in the shop's own colour words, for the shop that uses it, and the usual reader for everyone else or when Jev does not answer. */
export async function readForShop(businessId: string, files: { assetId: string; bytes: Buffer }[], profile: ClothingProfile, signal?: AbortSignal, words?: () => Promise<string[] | null>) {
  const { jevReads } = await import("./photo-reading-jev");
  if (jevReads(businessId)) try { return await readProductPhotos(files, profile, signal, "jev", await words?.()); } catch (error) {
    signal?.throwIfAborted(); console.warn("Jev did not read these photos, so the usual reader did:", error instanceof Error ? error.message : "failed");
  }
  return readProductPhotos(files, profile, signal);
}
