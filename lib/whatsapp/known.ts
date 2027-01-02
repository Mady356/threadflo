/**
 * What the rest of the shop knows about a message: pieces in the shop for something a buyer asked about, and open work
 * with the karigar who wrote. It is read from the shop's own records each time, so it is never an old copy, and it is shown
 * to the person only. The WhatsApp employee works without any of it.
 */
import { saleableUnit } from "@/lib/threadflo/retail-workflow";
import { allowedEntities } from "@/lib/server/sales-workspace";
import { WORKER_PARTY_TYPES } from "@/lib/communications/core";
import type { OperationalActor } from "@/lib/server/operational/authz";
import type { Job } from "@/lib/production/workspace";
import { dueText, dayOf, type Item, type Known, type Parts } from "./model";

type Actor = Pick<OperationalActor, "businessId" | "businessGroupId" | "userId" | "role">;
/** One screen asks about this many messages at most, the longest waiting first. */
const MOST = 12, last10 = (phone: string | null | undefined) => (phone ?? "").replace(/\D/g, "").slice(-10);
const got = <T,>(r: { data: T | null; error: unknown }): T => { if (r.error || !r.data) throw Error("The shop's records could not be read"); return r.data; };
const some = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
/** "maroon lehengas" finds "Lehenga, maroon": every word has to be in the name or colour. */
export const wordsOf = (about: string) => [...new Set(about.toLowerCase().split(/[^\p{L}\p{N}\p{M}]+/u).filter((w) => w.length > 2 && !/^(the|for|and|with|set)$/.test(w)).map((w) => w.replace(/(?<=[a-z]{3})s$/, "")))].slice(0, 5);

export async function knownFor(actor: Actor, items: Item[], { uses, can }: { uses: Parts; can: Parts }, db: any, branches: (a: Actor) => Promise<string[]> = (a) => allowedEntities(a as OperationalActor), now = Date.now()): Promise<Map<string, Known[]>> {
  const out = new Map<string, Known[]>(), add = (id: string, k: Known) => out.set(id, [...(out.get(id) ?? []), k]);
  const asked = uses.sales && can.sales ? items.filter((i) => (i.kind === "answer" || i.kind === "order") && i.role !== "supplier" && i.role !== "karigar" && i.about && wordsOf(i.about).length).slice(0, MOST) : [];
  const working = uses.production && can.production ? items.filter((i) => i.role === "karigar" && last10(i.phone).length === 10).slice(0, MOST) : [];
  if (!asked.length && !working.length) return out;
  const entities = await branches(actor); if (!entities.length) return out;
  await Promise.all([
    (async () => {
      if (!asked.length) return;
      const places = got<{ id: string; location_type: string }[]>(await db.from("inventory_locations").select("id,location_type").in("company_entity_id", entities).limit(1000)), here = new Set(places.filter((l) => !["external_party", "transit"].includes(l.location_type)).map((l) => l.id));
      for (const about of new Set(asked.map((i) => i.about!))) {
        // The first word narrows it in the database. The rest are checked here, against the name and colour together.
        const words = wordsOf(about), found = got<{ id: string; name: string; color: string | null }[]>(await db.from("products").select("id,name,color").eq("business_group_id", actor.businessGroupId).ilike("name", `%${words.at(-1)}%`).limit(300));
        const fits = found.filter((p) => { const t = `${p.name} ${p.color ?? ""}`.toLowerCase(); return words.every((w) => t.includes(w)); }); if (!fits.length || found.length === 300) continue; // too many to be sure
        const stock = got<{ location_id: string; status: string; quantity: unknown }[]>(await db.rpc("sales_catalogue_stock_summary", { p_group: actor.businessGroupId, p_products: fits.map((p) => p.id) }));
        const pieces = stock.filter((u) => here.has(u.location_id) && saleableUnit(u as never)).reduce((n, u) => n + Number(u.quantity), 0);
        const text = `${pieces ? `${Math.round(pieces * 1000) / 1000} in the shop` : "None in the shop"} · ${fits.length === 1 ? fits[0].name : `${some(fits.length, "item")} named like “${about}”`}`;
        for (const i of asked) if (i.about === about) add(i.id, { part: "sales", text });
      }
    })(),
    (async () => {
      if (!working.length) return;
      // One number, one karigar. A shared number, or one nobody saved, says nothing.
      const people = got<{ id: string; phone: string | null }[]>(await db.from("external_parties").select("id,phone").eq("business_group_id", actor.businessGroupId).in("party_type", WORKER_PARTY_TYPES).limit(5000));
      for (const i of working) {
        const same = people.filter((p) => last10(p.phone) === last10(i.phone)); if (same.length !== 1) continue;
        const jobs = got<{ workspace: Job | null }[]>(await db.from("production_jobs").select("workspace").eq("business_group_id", actor.businessGroupId).eq("assigned_party_id", same[0].id).eq("status", "active").in("company_entity_id", entities).limit(200)).flatMap((r) => (r.workspace?.status === "active" && r.workspace.worker === same[0].id ? [r.workspace] : []));
        const open = jobs.map((j) => ({ j, left: j.outputs.reduce((n, o) => n + Math.max(0, o.quantity - o.returned), 0) })).filter((x) => x.left > 0).sort((a, b) => (a.j.due || "9999").localeCompare(b.j.due || "9999"));
        if (!open.length) { add(i.id, { part: "production", text: "No open job with them" }); continue; }
        const units = new Set(open.flatMap((x) => x.j.outputs.map((o) => o.unit))), total = Math.round(open.reduce((n, x) => n + x.left, 0) * 1000) / 1000, due = open[0].j.due;
        add(i.id, { part: "production", text: [units.size === 1 ? `${total} ${[...units][0]} still with them` : `Work still with them`, some(open.length, "open job"), /^\d{4}-\d{2}-\d{2}$/.test(due ?? "") ? `due ${dueText(due!, dayOf(now)).replace(/^Due /, "").replace("Tomorrow", "tomorrow")}` : ""].filter(Boolean).join(" · ") });
      }
    })(),
  ]);
  return out;
}
