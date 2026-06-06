import { insertRow, requireFields, selectRows, updateRows } from "@/services/db";
import { logEvent } from "@/services/eventService";

export async function createProduct(input: Record<string, unknown>) {
  requireFields(input, ["business_group_id", "product_type"], "Product");
  const product = await insertRow("products", { status: "draft", source_type: "new", metadata: {}, ...input, title: input.title || `${input.product_type} needs title` }, "prod");
  await logEvent({ business_group_id: String(input.business_group_id), entity_type: "product", entity_id: String(product.id), event_type: "product_created", actor_user_id: input.created_by as string, source: "product_service", raw_payload: input, normalized_payload: product, notes: "Product record created" });
  return product;
}

export async function updateProduct(productId: string, patch: Record<string, unknown>) {
  return updateRows("products", { id: productId }, { ...patch, updated_at: new Date().toISOString() });
}

export async function getProductPassport(productId: string) {
  const [products, components, mediaLinks, movements, jobs, interactions, activity] = await Promise.all([
    selectRows("products", { id: productId }),
    selectRows("product_components", { product_id: productId }),
    selectRows("media_links", { linked_entity_type: "product", linked_entity_id: productId }),
    selectRows("inventory_movements", { product_id: productId }),
    selectRows("production_jobs", { product_id: productId }),
    selectRows("customer_interactions", { product_id: productId }),
    selectRows("activity_log", { entity_type: "product", entity_id: productId }),
  ]);
  return { product: products[0] ?? null, components, mediaLinks, movements, jobs, interactions, activity };
}

export async function linkProductToLegacyRecord(productId: string, legacyRecordId: string, actor_user_id?: string) {
  const link = await insertRow("legacy_links", { legacy_record_id: legacyRecordId, linked_entity_type: "product", linked_entity_id: productId, link_reason: "product lineage/reference", created_by: actor_user_id }, "legacy-link");
  await updateRows("legacy_erp_records", { id: legacyRecordId }, { linked_product_id: productId, enrichment_status: "partially_enriched" });
  return link;
}

export async function addProductComponent(input: Record<string, unknown>) {
  requireFields(input, ["product_id", "component_type"], "Product component");
  return insertRow("product_components", { status: "active", metadata: {}, ...input }, "pc");
}

export async function addProductMedia(productId: string, mediaId: string, relationship_type = "evidence") {
  return insertRow("media_links", { media_id: mediaId, linked_entity_type: "product", linked_entity_id: productId, relationship_type }, "media-link");
}

export const productService = { createProduct, updateProduct, getProductPassport, linkProductToLegacyRecord, addProductComponent, addProductMedia };
