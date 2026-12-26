import { createHash, randomUUID } from "node:crypto";
import { AuthError } from "./auth";
import {
  captureDB,
  captureCheck,
  captureTarget,
  finishCapture,
} from "./smart-capture";
import { passportAccess } from "./shared-passport";
import { draftPeople } from "./purchase-to-check";
import type { OperationalActor } from "./operational/authz";
import {
  registry,
  validateProfile,
  type ClothingProfile,
} from "@/lib/smart-capture/validation";
import {
  currentViews,
  analysisViews,
  mainPhoto,
  selectPhoto,
  stableJSON,
} from "@/lib/smart-capture/views";
import { sourceManifest } from "./capture-selection";
import { UUID } from "./sales-workspace";

import {classificationLaneEnabled, CLASSIFICATION_LANE} from './classification-lane';

export type PhotoFinalization = {
  operationId: string;
  role: string;
  replaceId?: string;
  makeMain?: boolean;
  category?: string;
  componentId?: string;
};
export function emptyPhotoProfile(
  id: string,
  business: string,
  item: string,
  category: string,
): ClothingProfile {
  const cat = (
    Object.hasOwn(registry.category_regions, category) ? category : "unknown"
  ) as keyof typeof registry.category_regions;
  return validateProfile({
    schema_version: "1.0.0",
    vocabulary_version: "1.0.0",
    profile_id: id,
    revision: 1,
    subject: {
      organisation_id: business,
      item_id: item,
      scope: "design",
      variant_id: null,
      lot_id: null,
      piece_id: null,
    },
    catalogue_kind: cat,
    components: [
      {
        component_id: "main",
        category: cat,
        role: "primary",
        label: cat,
        region_slots: registry.category_regions[cat].map((kind) => ({
          region_id: kind,
          kind,
          label: kind.replaceAll("_", " "),
        })),
      },
    ],
    assets: [],
    evidence: [],
    analysis_runs: [],
    observations: [],
    review_events: [],
  });
}
/** Bytes are verified first. The RPC commits attachment and existing queue work together. */
export async function finalizeProductPhoto(
  actor: OperationalActor,
  assetId: string,
  input: PhotoFinalization,
) {
  if (
    !UUID.test(input.operationId || "") ||
    !UUID.test(assetId) ||
    typeof input.role !== "string"
  )
    throw new AuthError("Invalid photo operation.", 400);
  const db = captureDB();
  // Source identity is immutable, even when captureAsset returns a bound product view.
  const asset = captureCheck(
    await db
      .from("capture_assets")
      .select("*")
      .eq("id", assetId)
      .eq("business_id", actor.businessId)
      .maybeSingle(),
  );
  if (!asset || asset.user_id !== actor.userId || asset.mode !== "product")
    throw new AuthError("Photo operation unavailable.", 403);
  await captureTarget(actor, {
    entity: asset.entity_id,
    mode: "product",
    targetType: asset.target_type,
    targetId: asset.target_id,
    lineId: asset.line_id,
  });
  let category = "unknown";
  if (asset.target_type === "product") {
    const access = await passportAccess(actor, asset.target_id);
    if (!access.canEdit)
      throw new AuthError("Catalogue editing is not permitted.", 403);
    category = String(access.product.category).toLowerCase().trim();
  }
  await finishCapture(actor, assetId);
  const payload = {
    role: input.role,
    replaceId: input.replaceId || null,
    makeMain: input.makeMain === true,
    componentId: input.componentId || null,
  };
  const previous = captureCheck(
    await db
      .from("product_photo_finalizations")
      .select("asset_id,payload,profile_id,run_id")
      .eq("business_id", actor.businessId)
      .eq("actor_id", actor.userId)
      .eq("operation_id", input.operationId)
      .maybeSingle(),
  );
  if (previous) {
    if (
      previous.asset_id !== assetId ||
      stableJSON(previous.payload) !== stableJSON(payload)
    )
      throw new AuthError(
        "Operation identity already used for another photo choice.",
        409,
      );
    return {
      assetId,
      profileId: previous.profile_id,
      runId: previous.run_id,
      status: "attached",
      replay: true,
    };
  }
  for (let attempt = 0; attempt < 3; attempt++) {
    const binding =
      asset.target_type === "draft"
        ? captureCheck(
            await db
              .from("product_profile_bindings")
              .select("profile_id")
              .eq("business_id", actor.businessId)
              .eq("draft_id", asset.target_id)
              .eq("line_id", asset.line_id)
              .maybeSingle(),
          )
        : null;
    let query = db
      .from("clothing_profiles")
      .select("*")
      .eq("business_id", actor.businessId);
    query = binding
      ? query.eq("id", binding.profile_id)
      : query
          .eq("entity_id", asset.entity_id)
          .eq("target_type", asset.target_type)
          .eq("target_id", asset.target_id)
          .eq("line_id", asset.line_id);
    const row = captureCheck(await query.maybeSingle());
    // The copy this person works on: their own, or one sent to be checked, where either of them may have taken a photo.
    const [holder] = asset.target_type === "draft" ? await draftPeople(db, actor, asset.target_id) : [];
    if (row && asset.target_type === "draft" && row.user_id !== actor.userId && !holder)
      throw new AuthError("Private draft profile.", 403);
    if (asset.target_type === "draft" && !(asset.target_id===`item:${asset.line_id}`&&UUID.test(asset.line_id)&&asset.source_line_identity?.standaloneItem===true)) {
      const drafts = captureCheck(
        await db
          .from("voucher_drafts")
          .select("document")
          .eq("business_id", actor.businessId)
          .eq("user_id", holder || actor.userId)
          .contains("document", { id: asset.target_id })
          .limit(2),
      );
      if (drafts.length !== 1)
        throw new AuthError(
          "Save this draft to the cloud before retrying photo attachment. The original is retained.",
          409,
        );
      const line = drafts[0].document.lines?.find(
        (l: { id: string }) => l.id === asset.line_id,
      );
      if (!line)
        throw new AuthError(
          "The source line was removed. Reopen the draft before attaching this photo.",
          409,
        );
      category = String(line.category || "unknown")
        .toLowerCase()
        .trim();
    }
    let document = row
      ? validateProfile(structuredClone(row.document))
      : emptyPhotoProfile(
          randomUUID(),
          actor.businessId,
          asset.target_type === "product"
            ? asset.target_id
            : `draft:${asset.target_id}:${asset.line_id}`,
          category,
        );
    document.photo_selection ||= {
      active_ids: currentViews(document)
        .filter((a) => a.kind === "image")
        .map((a) => a.asset_id),
      main_id: mainPhoto(document)?.asset_id || null,
    };
    const component=input.componentId?document.components.find(c=>c.component_id===input.componentId):document.components.find(c=>c.role==='primary');
    if(!component)throw new AuthError('Photo component changed. Reload before attaching this original.',409);
    if (!document.assets.some((a) => a.asset_id === assetId))
      document.assets.push({
        asset_id: assetId,
        kind: "image",
        origin:
          asset.capture_method === "upload" ? "store_upload" : "store_capture",
        roles: [
          input.role as ClothingProfile["assets"][number]["roles"][number],
        ],
        component_ids: [
          component.component_id,
        ],
        asset_version: String(asset.version),
      });
    document = selectPhoto(document, assetId, input.replaceId, input.makeMain);
    document.revision = (row?.revision || 0) + 1;
    validateProfile(document);
    const views = analysisViews(document),
      ids = views.map((a) => a.asset_id);
    const assets = captureCheck(
      await db
        .from("capture_assets")
        .select("*")
        .eq("business_id", actor.businessId)
        .in("id", ids),
    );
    if (
      assets.length !== ids.length ||
      assets.reduce((n, a) => n + a.expected_size, 0) > 50 * 1024 * 1024
    )
      throw new AuthError(
        "Photo sources unavailable or exceed the 50 MB analysis limit.",
        409,
      );
    const ordered = ids.map((id) => assets.find((a) => a.id === id)!);
    const result = await db.rpc("finalize_product_photo", {
      p_business: actor.businessId,
      p_actor: actor.userId,
      p_operation: input.operationId,
      p_asset: assetId,
      p_payload: payload,
      p_document: document,
      p_revision: row?.revision || 0,
      p_run: {
        id: randomUUID(),
        assetIds: ids,
        inputKey: createHash("sha256")
          .update(`${actor.businessId}:${actor.userId}:${input.operationId}`)
          .digest("hex"),
        profileShape: {
          category: document.catalogue_kind,
          ...(classificationLaneEnabled(actor.businessId,asset.entity_id,document.components.find(c=>c.role==='primary')?.category)?{classificationLane:CLASSIFICATION_LANE}:{}),
          components: document.components,
          views,
        },
        manifest: sourceManifest(ordered),
      },
    });
    if (!result.error)
      return result.data as {
        assetId: string;
        profileId: string;
        runId: string;
        status: string;
        replay: boolean;
      };
    if (
      /photo_revision_conflict|duplicate key/.test(result.error.message) &&
      attempt < 2
    )
      continue;
    if (/photo_|passport_/.test(result.error.message))
      throw new AuthError(
        "Photo attachment conflicted with the current draft or product. Reopen the record and retry; the original is retained.",
        409,
      );
    throw new AuthError(
      "Photo attachment service unavailable. Migration 040 is required; the original is retained.",
      503,
    );
  }
  throw new AuthError(
    "Photo changed while saving. Retry the retained original.",
    409,
  );
}
