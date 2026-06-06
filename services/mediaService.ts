import { insertRow, requireFields, selectRows } from "@/services/db";
import { logEvent } from "@/services/eventService";

export async function createMediaAsset(input: Record<string, unknown>) {
  requireFields(input, ["business_group_id", "media_type", "storage_url", "purpose"], "Media asset");
  const media = await insertRow("media_assets", { source: "upload", metadata: {}, ...input }, "media");
  await logEvent({ business_group_id: String(input.business_group_id), entity_type: "media_asset", entity_id: String(media.id), event_type: "media_uploaded", actor_user_id: input.uploaded_by as string, source: "media_service", raw_payload: input, normalized_payload: { media_id: media.id, purpose: input.purpose }, notes: "Workflow evidence uploaded" });
  return media;
}

export async function linkMediaToEntity(mediaId: string, linked_entity_type: string, linked_entity_id: string, relationship_type = "evidence", notes?: string) {
  return insertRow("media_links", { media_id: mediaId, linked_entity_type, linked_entity_id, relationship_type, notes }, "media-link");
}

export async function getMediaForEntity(linked_entity_type: string, linked_entity_id: string) {
  return selectRows("media_links", { linked_entity_type, linked_entity_id });
}

export const mediaService = { createMediaAsset, linkMediaToEntity, getMediaForEntity };
