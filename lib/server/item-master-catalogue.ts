import { AuthError } from "./auth";
import { canAccessFunction } from "@/lib/function-access";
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
    if (message.includes("catalogue_code_in_use")) throw new AuthError("That business code or retained alias is already used. Choose a different code.",409);
    if (message.includes("catalogue_permission_denied")) throw new AuthError("Item creation is not permitted in this branch.",403);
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
  const data = await rpc("item_master_directory", {
    p_group: actor.businessGroupId,
    p_entity: entity,
    p_query: catalogueSearch(url.searchParams.get("q") || ""),
    p_category: catalogueSearch(url.searchParams.get("category") || ""),
    p_offset: offset,
  });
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
    const facts = await passportDatabase().rpc('more_variant_facts', {p_group:actor.businessGroupId,p_entity:product.current_entity_id,p_product:id});
    if (!facts.error && Array.isArray(facts.data)) data.variants = data.variants.map((variant:{id:string}) => ({...variant,...facts.data.find((fact:{id:string})=>fact.id===variant.id)}));
  }
  const parent = product.parent_product_id || product.metadata?.catalogue_family_id;
  data.parentId = parent && parent !== id && data.variants.some((variant:{id:string}) => variant.id === parent) ? parent : null;
  data.price.editable =
    data.price.editable &&
    canEdit &&
    ["owner", "admin", "manager"].includes(actor.role);
  if (data.wholesale)
    data.wholesale.editable = data.wholesale.editable && canEdit &&
      ["owner", "admin", "manager"].includes(actor.role);
  return data;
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
      (body.code != null && (typeof body.code !== "string" || body.code.length > 160 || /[\u0000-\u001f\u007f]/.test(body.code) || uuid.test(body.code))) ||
      [body.colour,body.size].some(value=>value!=null&&(typeof value!=="string"||value.length>80||/[\u0000-\u001f\u007f]/.test(value)))
    )
      throw new AuthError("Enter a name, category and stock unit.", 400);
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
    };
  } else if (body.action === "price" || body.action === "wholesale_price") {
    const access = await passportAccess(actor, String(body.product || ""));
    if (!access.canEdit || !["owner", "admin", "manager"].includes(actor.role))
      throw new AuthError(
        "Selling-price changes require an authorised manager.",
        403,
      );
    entity = access.product.current_entity_id;
    if (
      typeof body.amount !== "number" ||
      !Number.isFinite(body.amount) ||
      body.amount < 0 ||
      body.amount > 100000000 ||
      Math.round(body.amount * 100) / 100 !== body.amount ||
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
