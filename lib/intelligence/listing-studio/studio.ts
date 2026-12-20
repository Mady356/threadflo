import { createHash } from "node:crypto";
import {
  MEASUREMENTS,
  SLOTS,
  listingContent,
  requiredSlots,
  resolveFacts,
  type Fact,
  type ListingContent,
} from "./content";
import {
  REQUIRED_ANGLES,
  categoryKind,
  chooseHero,
  missingAngles,
  photoQa,
  type PhotoQa,
} from "./image-qa";
import type { ListingSnapshot, ProductInput, StaffConfirm } from "./types";
import { mapVariants, sizeRank, type DraftVariant } from "./variants";

export const LISTING_STUDIO_SCHEMA = "threadflo.listing-studio.v1";
const STALE_DAYS = 30;

export type ChecklistItem = {
  kind: "confirm_fact" | "photo" | "variant" | "owner_decision" | "recheck";
  code: string;
  text: string;
  blocking: boolean;
};
export type ShopifyDraft = {
  title: string;
  descriptionHtml: string;
  productType: string;
  vendor: null;
  handle: string;
  tags: string[];
  status: "DRAFT";
  options: { name: string; values: string[] }[];
  variants: DraftVariant[];
  media: {
    photoId: string;
    position: number;
    alt: string;
    plan: PhotoQa["plan"];
  }[];
  seo: { title: string; description: string };
};
export type ProductResult = {
  designId: string;
  code: string;
  caseKey: string;
  revision: string;
  status:
    "ready_for_owner_review" | "needs_staff" | "already_listed" | "abstained";
  reasons: string[];
  draft: ShopifyDraft | null;
  claims: Fact[];
  staffToConfirm: StaffConfirm[];
  sizeChart: {
    size: string;
    measurements: { label: string; value: string; observationId: string }[];
  }[];
  imageQa: {
    hero: { photoId: string | null; reason: string };
    missingAngles: string[];
    photos: PhotoQa[];
    excludedFromMedia: string[];
  };
  variants: {
    excluded: { colourwayId: string; reason: string }[];
    issues: ReturnType<typeof mapVariants>["issues"];
    alreadyListed: { colourwayId: string; shopifyVariant: string }[];
  };
  checklist: ChecklistItem[];
  untrustedText: {
    supplierDescription: "absent" | "present_not_used";
    ocrText: "absent" | "present_not_used";
  };
  caveats: string[];
  /** Buyer search words from reviewed facts only; null when no draft was made. */
  search: ListingContent["search"] | null;
};

const sha = (v: unknown) =>
  createHash("sha256").update(JSON.stringify(v)).digest("hex");
const days = (from: string, to: string) =>
  (Date.parse(to) - Date.parse(from)) / 86_400_000;

/** Forced at the last step: whatever the inputs say, a draft is a draft. */
function asDraft(d: Omit<ShopifyDraft, "status">): ShopifyDraft {
  return Object.freeze({ ...d, status: "DRAFT" as const });
}

export function studioProduct(
  snapshot: ListingSnapshot,
  product: ProductInput,
): ProductResult {
  const kind = categoryKind(product.category);
  const caseKey = sha([
    "listing-studio",
    snapshot.businessId,
    product.designId,
  ]).slice(0, 20);
  const caveats: string[] = [];
  const untrustedText = {
    supplierDescription: product.supplierDescription?.trim()
      ? ("present_not_used" as const)
      : ("absent" as const),
    ocrText: product.ocrText?.trim()
      ? ("present_not_used" as const)
      : ("absent" as const),
  };
  if (
    untrustedText.supplierDescription !== "absent" ||
    untrustedText.ocrText !== "absent"
  )
    caveats.push(
      "Supplier description or label OCR text is present. It is source data only; claims come from reviewed Passport facts.",
    );
  if (product.evidence?.retrievedAt) {
    const age = days(product.evidence.retrievedAt, snapshot.generatedAt);
    if (!Number.isFinite(age))
      caveats.push("Evidence time is not a valid date.");
    else if (age > STALE_DAYS)
      caveats.push(
        `Reviewed facts were read ${Math.floor(age)} days before this snapshot; re-check them.`,
      );
  }

  const v = mapVariants(product, snapshot.itemMasters, snapshot.shopify);
  const required = requiredSlots(kind);
  const { facts, staff } = resolveFacts(product.evidence, SLOTS, required);

  // Size chart: variant-scope reviewed measurements, one row per size; product-level measurements otherwise.
  const sizeRows = new Map<
    string,
    {
      size: string;
      measurements: { label: string; value: string; observationId: string }[];
    }
  >();
  const sizedVariants = v.variants.filter((x) =>
    x.optionValues.some((o) => o.optionName === "Size"),
  );
  for (const dv of sizedVariants) {
    const c = product.colourways.find((x) => x.id === dv.threadfloVariantId)!;
    const size = dv.optionValues.find((o) => o.optionName === "Size")!.name;
    const r = resolveFacts(c.evidence, MEASUREMENTS, [], `size ${size}`);
    const measurements = r.facts.map((f) => ({
      label: f.label,
      value: f.value,
      observationId: f.observationId,
    }));
    const existing = sizeRows.get(size);
    if (!existing) sizeRows.set(size, { size, measurements });
    else {
      for (const m of measurements) {
        const other = existing.measurements.find((e) => e.label === m.label);
        if (other && other.value !== m.value)
          staff.push({
            slot: "measurements",
            label: `${m.label} for size ${size}`,
            reason: "conflicting_values_across_colourways",
            attributes: [],
            scope: `size ${size}`,
          });
        else if (!other) existing.measurements.push(m);
      }
    }
  }
  for (const row of sizeRows.values())
    if (!row.measurements.length)
      staff.push({
        slot: "measurements",
        label: `Measurements for size ${row.size}`,
        reason: "not_reviewed",
        attributes: MEASUREMENTS.flatMap((m) => m.attributes),
        scope: `size ${row.size}`,
      });
  const productMeasures = resolveFacts(product.evidence, MEASUREMENTS, []);
  const allFacts = [
    ...facts,
    ...(sizedVariants.length ? [] : productMeasures.facts),
  ];
  if (!sizedVariants.length) staff.push(...productMeasures.staff);
  if (
    !sizedVariants.length &&
    !productMeasures.facts.length &&
    !staff.some((s) => s.slot === "measurements")
  )
    staff.push({
      slot: "measurements",
      label: "Measurements",
      reason: "absent",
      attributes: MEASUREMENTS.flatMap((m) => m.attributes),
    });
  const sizeChart = [...sizeRows.values()]
    .filter((r) => r.measurements.length)
    .sort(
      (a, b) =>
        sizeRank(a.size) - sizeRank(b.size) || a.size.localeCompare(b.size),
    );

  // Photos: compare against the colourway the photo shows, else the only colourway, else the reviewed colour.
  const verified = product.colourways.filter(
    (c) => c.designId === product.designId && c.verified && !c.archived,
  );
  const productColour = facts.find((f) => f.slot === "colour")?.value ?? null;
  const colourFor = (colourwayId?: string | null) => {
    const c =
      verified.find((x) => x.id === colourwayId) ??
      (verified.length === 1 ? verified[0] : null);
    return c?.colour ?? (verified.length > 1 ? null : productColour);
  };
  const reviewedColourByPhoto = new Map(
    product.photos.map((p) => [p.id, colourFor(p.colourwayId)]),
  );
  const heroChecked = chooseHero(
    product.photos,
    kind,
    (p) => reviewedColourByPhoto.get(p.id) ?? null,
  );
  const photos = product.photos.map((p) =>
    photoQa(
      p,
      kind,
      reviewedColourByPhoto.get(p.id) ?? null,
      p.id === heroChecked.photoId,
    ),
  );
  const angles = missingAngles(product.photos, kind);
  if (photos.some((p) => !p.measured))
    caveats.push(
      "Some photos were not measured; image checks abstained for them.",
    );
  const excludedFromMedia = photos
    .filter((p) => p.issues.some((i) => i.severity === "blocking"))
    .map((p) => p.photoId);

  const checklist: ChecklistItem[] = [];
  for (const s of staff)
    checklist.push({
      kind: "confirm_fact",
      code: `confirm:${s.slot}${s.scope ? `:${s.scope}` : ""}`,
      text: `Staff to confirm ${s.label.toLowerCase()} (${s.reason}).`,
      blocking: required.includes(s.slot) || s.slot === "measurements",
    });
  if (!heroChecked.photoId)
    checklist.push({
      kind: "photo",
      code: "no_hero_photo",
      text: "Add a sharp, well-lit front or overview photo for the hero image.",
      blocking: true,
    });
  for (const a of angles)
    checklist.push({
      kind: "photo",
      code: `missing_angle:${a}`,
      text: `Add a ${a} photo.`,
      blocking: false,
    });
  for (const p of photos)
    for (const i of p.issues.filter((x) => x.severity !== "info"))
      checklist.push({
        kind: "photo",
        code: `${i.code}:${p.photoId}`,
        text: i.detail,
        blocking: i.severity === "blocking",
      });
  for (const i of v.issues)
    checklist.push({
      kind: "variant",
      code: `${i.code}${i.colourwayId ? `:${i.colourwayId}` : ""}`,
      text: i.detail,
      blocking: i.blocking,
    });
  for (const c of caveats.filter((x) => x.includes("re-check")))
    checklist.push({
      kind: "recheck",
      code: "evidence_stale",
      text: c,
      blocking: false,
    });
  checklist.push(
    {
      kind: "owner_decision",
      code: "set_price",
      text: "Owner sets the price in Shopify; this draft carries no price.",
      blocking: false,
    },
    {
      kind: "owner_decision",
      code: "inventory_policy",
      text: "Shopify stock is not set by this draft; stock follows the confirmed variant mapping and authority rules.",
      blocking: false,
    },
    {
      kind: "owner_decision",
      code: "background_provider",
      text: "Background candidates come from the separate background step (open-source cut-out on Threadflo's worker, white or reviewed scene presets); each candidate needs staff review before use.",
      blocking: false,
    },
    {
      kind: "owner_decision",
      code: "approve_publish",
      text: "Owner reviews and approves before anything is pushed to Shopify (INT-CORE-001).",
      blocking: false,
    },
  );

  const reasons: string[] = [];
  let status: ProductResult["status"];
  let draft: ShopifyDraft | null = null;
  let search: ProductResult["search"] = null;
  if (!product.evidence) {
    status = "abstained";
    reasons.push(
      product.evidenceGap === "permission_denied"
        ? "evidence_permission_denied"
        : "evidence_unavailable",
    );
  } else if (!v.variants.length && v.alreadyListed.length) {
    status = "already_listed";
    reasons.push("all_verified_variants_already_on_shopify");
  } else {
    const content = listingContent({
      kind,
      category: product.category,
      code: product.code,
      facts: allFacts,
      colourOption: v.colourOption,
      colours: v.colours,
      sizeChart,
    });
    search = content.search;
    const order = REQUIRED_ANGLES[kind].flatMap((a) => a.roles);
    const rank = (p: PhotoQa) =>
      p.photoId === heroChecked.photoId
        ? -1
        : Math.min(
            ...p.roles.map((r) => (order.includes(r) ? order.indexOf(r) : 99)),
          );
    const media = photos
      .filter((p) => !excludedFromMedia.includes(p.photoId))
      .sort((a, b) => rank(a) - rank(b) || a.photoId.localeCompare(b.photoId))
      .map((p, i) => ({
        photoId: p.photoId,
        position: i + 1,
        alt: `${content.title} – ${(p.roles[0] ?? "photo").replace(/_/g, " ")}`.slice(
          0,
          120,
        ),
        plan: p.plan,
      }));
    draft = asDraft({
      title: content.title,
      descriptionHtml: content.descriptionHtml,
      productType: content.productType,
      vendor: null,
      handle: content.handle,
      tags: content.tags,
      options: v.options,
      variants: v.variants,
      media,
      seo: content.seo,
    });
    const blocking = checklist.filter((c) => c.blocking);
    status = blocking.length ? "needs_staff" : "ready_for_owner_review";
    reasons.push(
      ...new Set(
        blocking.map((c) =>
          c.kind === "confirm_fact" ? "unreviewed_facts" : c.code.split(":")[0],
        ),
      ),
    );
  }
  const body = {
    designId: product.designId,
    code: product.code,
    caseKey,
    status,
    reasons,
    draft,
    claims: allFacts,
    staffToConfirm: staff,
    sizeChart,
    imageQa: {
      hero: heroChecked,
      missingAngles: angles,
      photos,
      excludedFromMedia,
    },
    variants: {
      excluded: v.excluded,
      issues: v.issues,
      alreadyListed: v.alreadyListed,
    },
    checklist,
    untrustedText,
    caveats,
    search,
  };
  return { ...body, revision: sha(body).slice(0, 16) };
}

export type GapReason =
  | "evidence_unavailable"
  | "no_hero_photo"
  | "missing_angles"
  | "unreviewed_facts"
  | "colour_cast_risk"
  | "image_quality"
  | "variant_mapping_missing"
  | "photos_not_measured";

export function gapReport(snapshot: ListingSnapshot, results: ProductResult[]) {
  const products = results.map((r) => {
    const reasons = new Set<GapReason>();
    if (r.status === "abstained") reasons.add("evidence_unavailable");
    if (!r.imageQa.hero.photoId) reasons.add("no_hero_photo");
    if (r.imageQa.missingAngles.length) reasons.add("missing_angles");
    if (r.staffToConfirm.length) reasons.add("unreviewed_facts");
    const issueCodes = r.imageQa.photos.flatMap((p) =>
      p.issues.map((i) => i.code),
    );
    if (
      issueCodes.includes("colour_mismatch_risk") ||
      issueCodes.includes("background_tint")
    )
      reasons.add("colour_cast_risk");
    if (
      issueCodes.some((c) =>
        ["blurred", "too_small", "underexposed"].includes(c),
      )
    )
      reasons.add("image_quality");
    if (issueCodes.includes("not_measured")) reasons.add("photos_not_measured");
    if (r.variants.issues.some((i) => i.blocking))
      reasons.add("variant_mapping_missing");
    return {
      designId: r.designId,
      code: r.code,
      status: r.status,
      listingReady: r.status === "ready_for_owner_review",
      reasons: [...reasons],
    };
  });
  const listed = new Set(
    (snapshot.shopify?.confirmedMappings ?? []).map((m) => m.threadfloVariant),
  );
  const inStockNotListed = snapshot.shopify
    ? snapshot.products.flatMap((p) =>
        p.colourways
          .filter(
            (c) =>
              c.designId === p.designId &&
              c.verified &&
              !c.archived &&
              typeof c.available === "number" &&
              c.available > 0 &&
              !listed.has(c.id),
          )
          .map((c) => ({
            designId: p.designId,
            code: p.code,
            colourwayId: c.id,
            available: c.available as number,
          })),
      )
    : null;
  const unknownStock = snapshot.products.flatMap((p) =>
    p.colourways.filter((c) => c.available === null).map((c) => c.id),
  );
  return {
    products,
    counts: {
      products: products.length,
      listingReady: products.filter((p) => p.listingReady).length,
    },
    inStockNotListed,
    note: "A selection list for the owner. Nothing is listed automatically; the owner chooses what to publish (INT-CORE-001).",
    caveats: [
      ...(snapshot.shopify
        ? []
        : [
            "Shopify catalogue was not read: listing state is unknown, so in-stock-not-listed is not reported.",
          ]),
      ...(unknownStock.length
        ? [
            `${unknownStock.length} colourway(s) have unknown stock and are not counted as in stock.`,
          ]
        : []),
    ],
  };
}

/** Pure entry point. No network, no clock, no writes. */
export function runListingStudio(snapshot: ListingSnapshot) {
  if (snapshot?.schema !== "threadflo.listing-studio.snapshot.v1")
    throw new Error("unsupported_snapshot_schema");
  const products = [...snapshot.products]
    .sort((a, b) => a.designId.localeCompare(b.designId))
    .map((p) => studioProduct(snapshot, p));
  return {
    schema: LISTING_STUDIO_SCHEMA,
    generatedAt: snapshot.generatedAt,
    businessId: snapshot.businessId,
    authority: "propose_only" as const,
    authorizedActions: [] as never[],
    products,
    gapReport: gapReport(snapshot, products),
    caveats: [
      ...(snapshot.products.length ? [] : ["Catalogue snapshot is empty."]),
      ...(snapshot.shopify &&
      days(snapshot.shopify.asOf, snapshot.generatedAt) > 2
        ? ["Shopify read is more than 2 days old."]
        : []),
      "Design not checked against current Brain decisions from this environment; see docs/agents/listing-studio.md.",
    ],
  };
}
