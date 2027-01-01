import { decodeCursor, encodeCursor } from "@/lib/server/keyset-cursor";
import { AuthError } from "./auth";
import { canAccessFunction } from "@/lib/function-access";
import { barcodeItemsOn, productBarcode } from "@/lib/item-barcode";
import { goodHsn } from "@/lib/tax/item-gst";
import type { OperationalActor } from "./operational/authz";
import { passportDatabase, passportLocalDB } from "./passport-database";
import { passportAccess } from "./shared-passport";
import {
  catalogueSearch,
  type CatalogueContext,
  type CatalogueDirectory,
} from "@/lib/item-master-contract";

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export async function catalogueBranch(
  actor: OperationalActor,
  entity: string,
  write = false,
) {
  if (
    !uuid.test(entity) ||
    !canAccessFunction(
      actor.role,
      write ? "item_master_create" : "view_product_passport",
    )
  )
    throw new AuthError("Item Master is not permitted.", 403);
  const db = passportDatabase();
  const [branch, grants] = await Promise.all([
    db
      .from("company_entities")
      .select("id,name")
      .eq("id", entity)
      .eq("business_group_id", actor.businessGroupId)
      .maybeSingle(),
    db
      .from("entity_access")
      .select("permissions")
      .eq("user_id", actor.userId)
      .eq("company_entity_id", entity),
  ]);
  if (branch.error || grants.error)
    throw new AuthError("Could not verify catalogue access.", 503);
  if (!branch.data) throw new AuthError("Branch not found.", 404);
  const admin = ["owner", "admin", "manager"].includes(actor.role),
    permissions = grants.data || [];
  if (
    (!admin && !permissions.some((g) => g.permissions?.view === true)) ||
    permissions.some(
      (g) =>
        g.permissions?.view === false ||
        g.permissions?.view_product_passport === false ||
        (write && g.permissions?.item_master_create === false),
    )
  )
    throw new AuthError("Branch catalogue access denied.", 403);
  return branch.data;
}
async function rpc(name: string, args: Record<string, unknown>) {
  const local = passportLocalDB();
  const order: Record<string, string[]> = {
    item_design_directory: ["p_group", "p_entity", "p_query", "p_category", "p_offset"],
    item_design_directory_after: ["p_group", "p_entity", "p_query", "p_category", "p_after_at", "p_after_id"],
    item_master_directory: [
      "p_group",
      "p_entity",
      "p_query",
      "p_category",
      "p_offset",
    ],
    item_master_context: ["p_business", "p_group", "p_entity", "p_product"],
    item_master_command: [
      "p_business",
      "p_group",
      "p_actor",
      "p_entity",
      "p_operation",
      "p_request",
    ],
  };
  if (!order[name]) throw Error("Unsupported catalogue operation");
  try {
    if (local) {
      const values = order[name].map((k) => args[k]);
      return (
        await local.query(
          `select ${name}(${values.map((_, i) => `$${i + 1}`).join(",")}) as result`,
          values,
        )
      ).rows[0].result;
    }
    const result = await passportDatabase().rpc(name, args);
    if (result.error) throw result.error;
    return result.data;
  } catch (error) {
    const message = String((error as { message?: string }).message || "");
    if (/catalogue_(conflict|operation_changed)/.test(message))
      throw new AuthError(
        "This record changed. Reload before editing. A retry must use the original request.",
        409,
      );
    if (message.includes("catalogue_variant_in_use"))
      throw new AuthError("This design already has a variant with that colour and size.", 409);
    if (message.includes("catalogue_barcode_in_use"))
      throw new AuthError("Another item already has this barcode.", 409);
    if (message.includes("catalogue_code_in_use"))
      throw new AuthError(
        "That business code or retained alias is already used. Choose a different code.",
        409,
      );
    if (message.includes("catalogue_permission_denied"))
      throw new AuthError(
        "Catalogue changes are not permitted in this branch.",
        403,
      );
    if (message.includes("catalogue_not_found"))
      throw new AuthError("Product not found in this branch.", 404);
    if (message.includes("catalogue_price_scope"))
      throw new AuthError(
        "A stock or Item Master price overrides this rate. Use its authorised pricing workflow.",
        409,
      );
    if (message.includes("catalogue_invalid"))
      throw new AuthError("Check the catalogue fields.", 400);
    throw new AuthError(
      "Catalogue service unavailable. Check migration 056; no save is being claimed.",
      503,
    );
  }
}
export async function catalogueDirectory(
  actor: OperationalActor,
  url: URL,
): Promise<CatalogueDirectory> {
  const entity = url.searchParams.get("entity") || "",
    branch = await catalogueBranch(actor, entity);
  const offset = Number(url.searchParams.get("offset") || 0);
  if (!Number.isInteger(offset) || offset < 0 || offset > 100000)
    throw new AuthError("Invalid page.", 400);
  const designs = url.searchParams.get("view") === "designs";
  // Designs page by keyset when the client sends a cursor or asks for one.
  const keyset = designs && (url.searchParams.get("keyset") === "1" || url.searchParams.has("after"));
  const after = keyset ? decodeCursor(url.searchParams.get("after"), ["id", "at"]) : null;
  const directory = designs ? (keyset ? "item_design_directory_after" : "item_design_directory") : "item_master_directory";
  const data = await rpc(directory, {
    p_group: actor.businessGroupId,
    p_entity: entity,
    p_query: catalogueSearch(url.searchParams.get("q") || ""),
    p_category: catalogueSearch(url.searchParams.get("category") || ""),
    ...(keyset ? { p_after_at: after?.at ?? null, p_after_id: after?.id ?? null } : { p_offset: offset }),
  });
  if (keyset) {
    data.after = encodeCursor(data.cursor);
    delete data.cursor;
    data.next = data.after ? offset + 40 : null;
  }
  let canCreate = false;
  try {
    await catalogueBranch(actor, entity, true);
    canCreate = true;
  } catch {
    /* Read-only catalogue is still usable. */
  }
  return { ...data, branch: branch.name, canCreate };
}
export async function catalogueContext(
  actor: OperationalActor,
  id: string,
): Promise<CatalogueContext> {
  const { product, canEdit } = await passportAccess(actor, id);
  const data = await rpc("item_master_context", {
    p_business: actor.businessId,
    p_group: actor.businessGroupId,
    p_entity: product.current_entity_id,
    p_product: id,
  });
  if (!passportLocalDB()) {
    // Optional during migration rollout: an unavailable projection is never zero.
    const facts = await passportDatabase().rpc("more_variant_facts", {
      p_group: actor.businessGroupId,
      p_entity: product.current_entity_id,
      p_product: id,
    });
    if (!facts.error && Array.isArray(facts.data))
      data.variants = data.variants.map((variant: { id: string }) => ({
        ...variant,
        ...facts.data.find((fact: { id: string }) => fact.id === variant.id),
      }));
  }
  const parent =
    product.parent_product_id || product.metadata?.catalogue_family_id;
  data.parentId =
    parent &&
    parent !== id &&
    data.variants.some((variant: { id: string }) => variant.id === parent)
      ? parent
      : null;
  await catalogueDefaults(actor, product.current_entity_id, data);
  data.price.editable =
    data.price.editable &&
    canEdit &&
    ["owner", "admin", "manager"].includes(actor.role);
  if (data.wholesale)
    data.wholesale.editable =
      data.wholesale.editable &&
      canEdit &&
      ["owner", "admin", "manager"].includes(actor.role);
  return data;
}

/** Read persisted defaults separately from stock overrides. Never infer a default
 * from the price of an existing piece or from a similarly named product. */
async function catalogueDefaults(
  actor: OperationalActor,
  entity: string,
  data: CatalogueContext,
) {
  const ids = Array.from(
    new Set([data.id, ...data.variants.map((row) => row.id)]),
  );
  const local = passportLocalDB();
  const db = passportDatabase();
  try {
    const products = local
      ? {
          data: (
            await local.query(
              "select id, metadata, to_jsonb(p)->'price' as price, to_jsonb(p)->>'item_master_id' as item_master_id from products p where business_group_id=$1 and current_entity_id=$2 and id=any($3::uuid[])",
              [actor.businessGroupId, entity, ids],
            )
          ).rows,
          error: null,
        }
      : await db
          .from("products")
          .select("id,metadata,price,item_master_id")
          .eq("business_group_id", actor.businessGroupId)
          .eq("current_entity_id", entity)
          .in("id", ids);
    if (products.error || !products.data) return;
    const masterIds = Array.from(
      new Set(products.data.map((row) => row.item_master_id).filter(Boolean)),
    );
    const masters = masterIds.length
      ? local
        ? {
            data: (
              await local.query(
                "select id,gst_inclusive_retail_rate from item_masters where business_group_id=$1 and id=any($2::uuid[])",
                [actor.businessGroupId, masterIds],
              )
            ).rows,
            error: null,
          }
        : await db
            .from("item_masters")
            .select("id,gst_inclusive_retail_rate")
            .eq("business_group_id", actor.businessGroupId)
            .in("id", masterIds)
      : { data: [], error: null };
    const amount = (value: unknown): number | null => {
      const n =
        typeof value === "number"
          ? value
          : typeof value === "string" && /^[0-9]+(?:\.[0-9]+)?$/.test(value)
            ? Number(value)
            : NaN;
      return Number.isFinite(n) && n >= 0 ? n : null;
    };
    for (const row of products.data) {
      // Missing master access is unknown, never a fabricated zero or fallback.
      if (row.item_master_id && masters.error) continue;
      const master = masters.data?.find(
        (candidate) => candidate.id === row.item_master_id,
      );
      if (row.item_master_id && !master) continue;
      const value = row.item_master_id
        ? amount(master?.gst_inclusive_retail_rate)
        : (amount(row.metadata?.gst_inclusive_retail_rate) ??
          amount(row.price));
      if (row.id === data.id) data.defaultPrice = value;
      const variant = data.variants.find(
        (candidate) => candidate.id === row.id,
      );
      if (variant) {
        variant.defaultPrice = value;
        variant.colour = row.metadata?.colour || "";
        variant.size = row.metadata?.size || "";
      }
    }
    const history=local
      ? {data:(await local.query("select operation_id,created_at,actor_id,product_id,request,result from catalogue_operations where business_id=$1 and product_id=any($2::uuid[]) and request->>'action' in ('price','wholesale_price') order by created_at desc limit 50",[actor.businessId,ids])).rows,error:null}
      : await db.from("catalogue_operations").select("operation_id,created_at,actor_id,product_id,request,result").eq("business_id",actor.businessId).in("product_id",ids).in("request->>action",["price","wholesale_price"]).order("created_at",{ascending:false}).limit(50);
    if(!history.error&&history.data) data.defaultHistory=history.data.map(row=>({id:row.operation_id,at:row.created_at instanceof Date?row.created_at.toISOString():row.created_at,actor:row.actor_id,action:row.request.action,before:row.result.before,after:row.result.after,productId:row.product_id,code:data.variants.find(variant=>variant.id===row.product_id)?.code||data.code}));
  } catch {
    // An optional projection failure must not conceal the working catalogue.
    // An absent field is rendered as unavailable, not as an unset rate.
  }
}
function validPrice(value: unknown) {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 &&
    value <= 100000000 && Math.round(value * 100) / 100 === value;
}

/** The barcode already on the product and its HSN code. Empty ones are left out. */
export function barcodeRequest(body: Record<string, unknown>, on = barcodeItemsOn()): { barcode?: string; hsn?: string } {
  const barcode = body.barcode || "", hsn = body.hsn || "";
  if (!barcode && !hsn) return {};
  if (!on) throw new AuthError("Adding items by barcode is not turned on.", 400);
  if (typeof barcode !== "string" || (barcode && productBarcode(barcode) !== barcode))
    throw new AuthError("Scan the product barcode again.", 400);
  if (typeof hsn !== "string" || (hsn && !goodHsn(hsn)))
    throw new AuthError("An HSN code has 4, 6 or 8 digits.", 400);
  return { ...(barcode ? { barcode } : {}), ...(hsn ? { hsn } : {}) };
}

export async function catalogueCommand(
  actor: OperationalActor,
  body: Record<string, unknown>,
) {
  if (!uuid.test(String(body.operationId || "")))
    throw new AuthError("A stable operation ID is required.", 400);
  let entity = String(body.entity || ""),
    request: Record<string, unknown>;
  if (body.action === "create") {
    await catalogueBranch(actor, entity, true);
    if (
      typeof body.title !== "string" ||
      !body.title.trim() ||
      body.title.length > 240 ||
      typeof body.category !== "string" ||
      body.category.length > 80 ||
      typeof body.unit !== "string" ||
      !body.unit.trim() ||
      body.unit.length > 20 ||
      (body.code != null &&
        (typeof body.code !== "string" ||
          body.code.length > 160 ||
          /[\u0000-\u001f\u007f]/.test(body.code) ||
          uuid.test(body.code))) ||
      [body.colour, body.size].some(
        (value) =>
          value != null &&
          (typeof value !== "string" ||
            value.length > 80 ||
            /[\u0000-\u001f\u007f]/.test(value)),
      )
    )
      throw new AuthError("Enter a name, category and stock unit.", 400);
    const scanned = barcodeRequest(body);
    if (body.parent) {
      const parent = await passportAccess(actor, String(body.parent));
      if (parent.product.current_entity_id !== entity)
        throw new AuthError("Variant parent is in another branch.", 403);
    }
    request = {
      action: "create",
      title: body.title.trim(),
      category: body.category.trim(),
      unit: body.unit.trim(),
      parent: body.parent || null,
      code: String(body.code || "").trim(),
      colour: String(body.colour || "").trim(),
      size: String(body.size || "").trim(),
      // Left out when empty, so a retry of an older request still matches.
      ...scanned,
    };
  } else if (body.action === "edit_design" || body.action === "edit_variant") {
    const access = await passportAccess(actor, String(body.product || ""));
    if (!access.canEdit) throw new AuthError("Catalogue changes are not permitted.", 403);
    entity = access.product.current_entity_id;
    await catalogueBranch(actor, entity, true);
    if (!Number.isSafeInteger(body.revision) || Number(body.revision) < 0)
      throw new AuthError("Reload the current item revision.", 400);
    request = {action: body.action, product: body.product, revision: body.revision};
    for (const field of body.action === "edit_design" ? ["title", "category"] : ["colour", "size"]) {
      const value = body[field];
      if (typeof value !== "string" || value.length > (field === "title" ? 240 : 80) ||
          (field === "title" && !value.trim()) || /[\u0000-\u001f\u007f]/.test(value))
        throw new AuthError("Check the " + field + " field.", 400);
      request[field] = value.trim();
    }
    if (["code","barcode","stock","quantity"].some(field => field in body))
      throw new AuthError("This editor preserves issued codes and stock.", 400);
    if (body.action === "edit_variant" && body.amount !== undefined) {
      if (!["owner","admin","manager"].includes(actor.role))
        throw new AuthError("Selling-price changes require an authorised manager.", 403);
      if (!validPrice(body.amount)) throw new AuthError("Enter a valid selling price.", 400);
      request.amount = body.amount;
    }
  } else if (body.action === "price" || body.action === "wholesale_price") {
    const access = await passportAccess(actor, String(body.product || ""));
    if (!access.canEdit || !["owner", "admin", "manager"].includes(actor.role))
      throw new AuthError(
        "Selling-price changes require an authorised manager.",
        403,
      );
    entity = access.product.current_entity_id;
    if (
      !validPrice(body.amount) ||
      !Number.isInteger(body.revision) ||
      Number(body.revision) < 0
    )
      throw new AuthError("Enter a valid price and revision.", 400);
    request = {
      action: body.action,
      product: body.product,
      amount: body.amount,
      revision: body.revision,
    };
  } else
    throw new AuthError(
      "Unsupported catalogue action. Codes cannot be edited here.",
      400,
    );
  return rpc("item_master_command", {
    p_business: actor.businessId,
    p_group: actor.businessGroupId,
    p_actor: actor.userId,
    p_entity: entity,
    p_operation: body.operationId,
    p_request: request,
  });
}
