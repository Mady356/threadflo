import { AuthError } from "./auth";
import { catalogueBranch } from "./item-master-catalogue";
import { passportDatabase } from "./passport-database";
import type { OperationalActor } from "./operational/authz";
import { barcodeForms, productBarcode, type BarcodeAnswer } from "@/lib/item-barcode";

/** What is known about a scanned barcode before an item is made from it. Writes nothing. */
export async function lookUpBarcode(
  actor: OperationalActor, entity: string, value: string,
  { allow = catalogueBranch, db = passportDatabase }: { allow?: typeof catalogueBranch; db?: typeof passportDatabase } = {},
): Promise<BarcodeAnswer> {
  await allow(actor, entity, true);
  const barcode = productBarcode(value);
  if (!barcode) return { kind: "invalid" };
  const { data, error } = await db().from("products").select("id,title,current_entity_id").eq("business_group_id", actor.businessGroupId).in("barcode", barcodeForms(barcode)).limit(20);
  if (error) throw new AuthError("Your items could not be checked for this barcode. Try again.", 503);
  if (data?.length) {
    const here = data.find((item) => item.current_entity_id === entity);
    return { kind: "exists", item: here ? { id: here.id, title: here.title } : null };
  }
  return { kind: "new", barcode };
}
