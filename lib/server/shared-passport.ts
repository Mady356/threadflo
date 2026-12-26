import { AuthError } from "./auth";
import { savedDetails } from "@/lib/threadflo/item-details";
import { intelligenceLocalDB } from "./intelligence-database";
import { captureCheck } from "./smart-capture";
import { passportDatabase as captureDB, passportLocalDB } from "./passport-database";
import {signPassportPhotos} from './passport-photos';
import type { OperationalActor } from "./operational/authz";
import { canAccessFunction } from "@/lib/function-access";
import { validateProfile } from "@/lib/smart-capture/validation";
import {
  stockBuckets,
  type PassportData,
  type PassportStock,
  type StockUnit,
} from "@/lib/passport/shared";
import { applyPassportReview, type PassportReview } from "./passport-review";
import { UUID } from "./sales-workspace";
import {resolveProductKnowledge,validateProductKnowledge} from '@/lib/passport/resolved';
import {captureMedia,validateProductMedia} from '@/lib/passport/media';
import {validatePassportData} from '@/lib/passport/contract';
import {compactPassportProfile} from '@/lib/passport/compact';

export async function passportAccess(actor: OperationalActor, id: string) {
  if (!UUID.test(id) || !canAccessFunction(actor.role, "view_product_passport"))
    throw new AuthError("Product passport not available.", 403);
  const db = captureDB();
  const product = captureCheck(
    await db
      .from("products")
      .select(
        "id,title,internal_code,barcode,category,current_entity_id,current_location_id,parent_product_id,metadata",
      )
      .eq("id", id)
      .eq("business_group_id", actor.businessGroupId)
      .maybeSingle(),
  );
  if (!product) throw new AuthError("Product not found.", 404);
  const grants = captureCheck(
    await db
      .from("entity_access")
      .select("permissions")
      .eq("user_id", actor.userId)
      .eq("company_entity_id", product.current_entity_id),
  );
  const admin = ["owner", "admin", "manager"].includes(actor.role);
  if (
    (!admin && !grants.some((g) => g.permissions?.view === true)) ||
    grants.some(
      (g) =>
        g.permissions?.view === false ||
        g.permissions?.view_product_passport === false,
    )
  )
    throw new AuthError("Branch passport access denied.", 403);
  return {
    product,
    canEdit:
      canAccessFunction(actor.role, "item_master_edit") &&
      !grants.some((g) => g.permissions?.item_master_edit === false),
  };
}
export async function passportProfile(
  actor: OperationalActor,
  productId: string,
  profileId: string,
) {
  const access = await passportAccess(actor, productId);
  const row = captureCheck(
    await captureDB()
      .from("clothing_profiles")
      .select("*")
      .eq("id", profileId)
      .eq("business_id", actor.businessId)
      .eq("target_type", "product")
      .eq("target_id", productId)
      .eq("entity_id", access.product.current_entity_id)
      .maybeSingle(),
  );
  if (!row)
    throw new AuthError(
      "This profile does not belong to the selected product.",
      404,
    );
  return { ...access, row, profile: validateProfile(row.document) };
}
export async function sharedPassport(
  actor: OperationalActor,
  id: string,
  profileId?: string,
  history=false,
  onScopedProfile?: (profile: ReturnType<typeof validateProfile>, rowId: string) => void,
): Promise<PassportData> {
  const { product: p, canEdit } = await passportAccess(actor, id);
  const result: PassportData = {
    product: {
      id: p.id,
      title: p.title,
      code:
        (typeof p.metadata?.business_product_code === "string"
          ? p.metadata.business_product_code
          : null) ||
        p.internal_code ||
        p.barcode ||
        '',
      category: p.category,
      entity: p.current_entity_id,
      location: p.current_location_id,
      legacyColour:
        typeof p.metadata?.color_note === "string"
          ? p.metadata.color_note
          : null,
      savedDetails: savedDetails(p.metadata),
    },
    canEdit,
    canInspect:['owner','admin'].includes(actor.role),
    profiles: [],
    profile: null,
  };
  try {
    const rows = captureCheck(
      await captureDB()
        .from("clothing_profiles")
        .select("id,line_id,document")
        .eq("business_id", actor.businessId)
        .eq("entity_id", p.current_entity_id)
        .eq("target_type", "product")
        .eq("target_id", id)
        .order("id")
        .limit(101),
    );
    if (rows.length > 100)
      throw new AuthError(
        "Too many scoped profiles; open an exact profile link.",
        409,
      );
    result.profiles = rows.map((r) => ({
      id: r.id,
      scope: r.document.subject.scope,
      variant: r.document.subject.variant_id,
      lot: r.document.subject.lot_id,
      piece: r.document.subject.piece_id,
    }));
    const chosen = profileId
      ? rows.find((r) => r.id === profileId)
      : rows.length === 1
        ? rows[0]
        : null;
    if (profileId && !chosen)
      throw new AuthError("Profile is not part of this product.", 404);
    if (chosen) {
      result.profileLineId = chosen.line_id;
      const source = validateProfile(chosen.document);
      onScopedProfile?.(source, chosen.id);
      const profile = structuredClone(source);
      // Supplier documents/notes and record fields never cross into the shared
      // presentation. Dedicated invoice permissions remain on their own routes.
      profile.assets = profile.assets.filter((a) => a.kind === "image");
      const images = new Set(profile.assets.map((a) => a.asset_id));
      profile.evidence = profile.evidence.filter(
        (e) => e.kind === "image_region" && images.has(e.asset_id),
      );
      const evidenceIds = new Set(profile.evidence.map((e) => e.evidence_id));
      profile.observations = profile.observations.map((o) => ({
        ...o,
        raw_text: null,
        evidence_ids: o.evidence_ids.filter((e) => evidenceIds.has(e)),
      }));
      profile.analysis_runs = [];
      result.profile = history?profile:compactPassportProfile(profile);
      // Media is optional: signing failures must not hide identity/reviewed data.
      if(!(passportLocalDB() || intelligenceLocalDB())) {
        let timeout:ReturnType<typeof setTimeout>|undefined;
        try {
          result.photoLinks=await Promise.race([
            signPassportPhotos(captureDB(),{business:actor.businessId,product:id,entity:p.current_entity_id,profile:chosen.id,line:chosen.line_id},result.profile),
            new Promise<never>((_,reject)=>{timeout=setTimeout(()=>reject(Error('Photo signing timed out')),2500);}),
          ]);
        } catch { /* Keep per-photo authorization routes as the fallback. */ }
        finally {if(timeout)clearTimeout(timeout);}
      }
    }
  } catch (e) {
    if (e instanceof AuthError && e.status === 404) throw e;
    result.profileError =
      e instanceof Error ? e.message : "Profile unavailable.";
  }
  let legacy:import('@/lib/passport/resolved').ProductKnowledge['legacy']={status:'available',claims:[]};
  if(!(passportLocalDB() || intelligenceLocalDB())){
   const r=await captureDB().from('product_knowledge_claims').select('id,product_id,variant_id,scope,scope_key,attribute,value,source_kind,verification_status,source_record_id,source_image_id,created_at,verified_at').eq('business_id',actor.businessId).eq('product_id',id).limit(101);
   legacy=r.error||r.data?.length===101?{status:'unavailable',claims:[]}:{status:'available',claims:(r.data||[]).filter(c=>
    (!c.variant_id||c.variant_id===result.profile?.subject.variant_id)&&
    (c.scope==='product'||c.scope==='supplier_spec'||(c.scope==='variant'&&c.variant_id===result.profile?.subject.variant_id)||(c.scope==='batch'&&Boolean(result.profile?.subject.lot_id)&&c.scope_key===result.profile?.subject.lot_id)))};
  }
  result.knowledge=validateProductKnowledge(resolveProductKnowledge(result.profile,legacy));
  result.gallery=validateProductMedia(result.profile?captureMedia(id,result.profile):[]);
  if(result.profile&&!(passportLocalDB() || intelligenceLocalDB())){
   const run=await captureDB().from('capture_runs').select('id,status').eq('business_id',actor.businessId).eq('profile_id',result.profile.profile_id).order('created_at',{ascending:false}).limit(1);
   result.analysis=run.error?null:run.data?.[0]?{...run.data[0],revision:result.profile.revision}:null;
  }
  if(!result.gallery.length&&!result.profiles.length&&!(passportLocalDB() || intelligenceLocalDB())){
   try{result.gallery=validateProductMedia(await (await import('./product-media')).legacyProductMedia(actor,id));}catch{result.profileError=result.profileError||'Legacy media unavailable.';}
  }
  return validatePassportData(result);
}
export async function reviewSharedPassport(
  actor: OperationalActor,
  id: string,
  profileId: string,
  body: PassportReview,
) {
  const { row, profile, canEdit } = await passportProfile(actor, id, profileId);
  if (!canEdit) throw new AuthError("Catalogue review is not permitted.", 403);
  const next = applyPassportReview(
    profile,
    body,
    actor.userId,
    new Date().toISOString(),
  );
  if (!next.replay) {
    const ok = captureCheck(
      await captureDB().rpc("save_clothing_profile", {
        p_business: actor.businessId,
        p_id: row.id,
        p_revision: row.revision,
        p_document: next.document,
      }),
    );
    if (!ok) {
      const latest = await passportProfile(actor, id, profileId);
      const reconciled = applyPassportReview(
        latest.profile,
        body,
        actor.userId,
        new Date().toISOString(),
      );
      if (!reconciled.replay)
        throw new AuthError("Profile changed; review current values.", 409);
    }
  }
  return sharedPassport(actor, id, profileId);
}
export async function passportStock(
  actor: OperationalActor,
  id: string,
): Promise<PassportStock> {
  const { product } = await passportAccess(actor, id),
    db = captureDB();
  const summary=await db.rpc('passport_stock_summary',{p_group:actor.businessGroupId,p_product:id,p_entity:product.current_entity_id});
  if(!summary.error&&summary.data)return summary.data as PassportStock;
  // Safe rollout: old deployments continue using the existing exact read until
  // migration 039 is approved/applied. Other database errors remain failures.
  if(summary.error&&!['42883','PGRST202'].includes(String(summary.error.code)))captureCheck(summary);
  // The selected current branch is the explicit scope; do not leak other branches.
  const [locationsResult, stockResult] = await Promise.all([
    db
      .from("inventory_locations")
      .select("id,name,location_type")
      .eq("company_entity_id", product.current_entity_id),
    db
      .from("inventory_units")
      .select("location_id,quantity,status,metadata")
      .eq("product_id", id)
      .eq("company_entity_id", product.current_entity_id)
      .limit(10001),
  ]);
  const locations = captureCheck(locationsResult),
    units = captureCheck(stockResult) as StockUnit[];
  if (units.length > 10000)
    throw new AuthError(
      "Stock summary is too large; use the inventory ledger.",
      503,
    );
  const stores = locations.filter(
    (l) => !["external_party", "transit"].includes(l.location_type),
  );
  const custody: PassportStock["custody"] = [];
  const unitsByLocation = new Map<string, StockUnit[]>();
  for (const unit of units) {
    const group = unitsByLocation.get(unit.location_id);
    if (group) group.push(unit); else unitsByLocation.set(unit.location_id, [unit]);
  }
  for (const location of locations) {
    for (const u of (unitsByLocation.get(location.id) || []).filter(
      (u) =>
        u.location_id === location.id &&
        u.quantity > 0 &&
        (u.status === "in_production" ||
          (location.location_type === "external_party" &&
            ["in_stock", "reserved"].includes(u.status))),
    )) {
      custody.push({
        location: location.name,
        quantity: u.quantity,
        unit: String(u.metadata?.unit || "pcs"),
        jobId:
          typeof u.metadata?.productionJob === "string"
            ? u.metadata.productionJob
            : null,
      });
    }
  }
  return {
    at: new Date().toISOString(),
    locations: stores.map((l) => ({
      id: l.id,
      name: l.name,
      here: l.id === product.current_location_id,
      ...stockBuckets(unitsByLocation.get(l.id) || []),
    })),
    custody,
  };
}
