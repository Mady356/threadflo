// Seeds the fictional "Palki Fashion" shop for npm run dev:comms through the real services.
import { randomUUID } from "node:crypto";
import { blankJob } from "../lib/production/workspace";
import { closeProductionDB, productionCommand, productionLocalDB } from "../lib/server/production-workspace";
import * as svc from "../lib/communications/service";
import { runCommsWorkerOnce } from "../lib/communications/worker";
import { automationsAllowed } from "../lib/communications/automation-policy";

const F = { user: "00000000-0000-4000-8000-000000000001", business: "00000000-0000-4000-8000-000000000002", group: "00000000-0000-4000-8000-000000000003", entity: "00000000-0000-4000-8000-000000000004" };

async function main() {
  const pg = productionLocalDB()!;
  const q = (sql: string, p: unknown[] = []) => pg.query(sql, p);
  await q("insert into businesses(id,name) values($1,'Palki Fashion')", [F.business]);
  await q("insert into business_groups(id,name,auth_business_id,is_demo) values($1,'Palki Fashion',$2,true)", [F.group, F.business]);
  await q("insert into auth.users(id,email) values($1,'fixture-owner@example.invalid')", [F.user]);
  await q("insert into users(id,name,role) values($1,'Fixture owner','owner')", [F.user]);
  await q("insert into company_entities(id,name,business_group_id) values($1,'Palki Fashion · Main branch',$2)", [F.entity, F.group]);
  const location = randomUUID();
  await q("insert into inventory_locations(id,name,company_entity_id,business_group_id) values($1,'Main Godown',$2,$3)", [location, F.entity, F.group]);
  const ramesh = randomUUID(), salma = randomUUID(), govind = randomUUID(), imran = randomUUID();
  // Fictional numbers in a reserved-looking range; nothing is ever sent from local mode.
  await q("insert into external_parties(id,name,party_type,phone,business_group_id) values ($1,'Ramesh Kumar','karigar','+91 90000 00001',$4),($2,'Salma Begum','tailor','9000000002',$4),($3,'Govind Dyeing Works','dyer',null,$4),($5,'Imran Sheikh','karigar','9000000003',$4)", [ramesh, salma, govind, F.group, imran]);
  const actor = { userId: F.user, businessId: F.business, businessGroupId: F.group, role: "owner", canRead: true, canAct: true, canManage: true };
  await svc.connectionAction(actor, "use_local");
  // Automatic messaging is off by default (44e8909d); seed the rules only where the policy allows them.
  if (automationsAllowed()) {
    await svc.updateRule(actor, "production.job_issued", { enabled: true, templateName: "threadflo_job_issued" });
    await svc.updateRule(actor, "production.receipt_recorded", { enabled: true, templateName: "threadflo_receipt_recorded" });
    await svc.updateRule(actor, "production.ready_declared", { enabled: true });
  }
  await svc.connectWorker(actor, { partyId: ramesh, consent: true, consentSource: "in_person" });
  await svc.connectWorker(actor, { partyId: imran, consent: true, consentSource: "phone_call" });

  const op = { userId: F.user, businessId: F.business, businessGroupId: F.group, role: "owner", isDemo: true } as any;
  async function issue(worker: string, item: string, n: number, process: string, rate: number | null, due: string, instructions = "") {
    const pid = randomUUID(), sid = randomUUID();
    await q("insert into products(id,sku,title,category,status,business_group_id) values($1,$2,$3,'Kurtas','active',$4)", [pid, pid, item, F.group]);
    await q("insert into inventory_units(id,product_id,sku,status,quantity,location_id,company_entity_id,metadata) values($1,$2,$3,'in_stock',$4,$5,$6,$7)", [sid, pid, item, n + 20, location, F.entity, { unit: "pcs" }]);
    let j: any = blankJob(randomUUID(), F.entity, new Date().toISOString());
    Object.assign(j, { worker, source: location, process, instructions, due, inputs: [{ id: randomUUID(), stockId: sid, productId: pid, name: item, code: item, unit: "pcs", quantity: n, used: 0, unused: 0, scrap: 0, loss: 0 }], rate: rate === null ? j.rate : { status: "agreed", rate, basis: "accepted", due: "acceptance", approved: 0, version: 1 } });
    j = (await productionCommand(op, F.entity, { id: j.id, revision: 0, operationId: randomUUID(), action: "save", payload: {}, document: j })).job;
    await productionCommand(op, F.entity, { id: j.id, revision: j.revision, operationId: randomUUID(), action: "issue", payload: {} });
  }
  const d = (days: number) => new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);
  await issue(ramesh, "Maroon Anarkali kurta", 40, "Zari embroidery", 180, d(3), "Gold zari on the yoke only.");
  await issue(salma, "Blouse size M", 20, "Stitching", 150, d(5));
  // Imran has several open jobs, so "10 ready" from him needs a "which job?" question.
  await issue(imran, "Teal short kurti", 25, "Mirror work", 95, d(2));
  await issue(imran, "Mustard dupatta", 60, "Hand finishing", null, d(4));
  await issue(imran, "Lehenga blouse — red", 15, "Zari embroidery", 220, d(6));
  await runCommsWorkerOnce({ sweep: true });
  console.log("Seeded Palki Fashion: Ramesh (1 job) and Imran (3 jobs) connected — job details sent via the local provider; Salma and Govind not connected.");
  await closeProductionDB();
}
main().catch(async (e) => { console.error(e); process.exitCode = 1; await closeProductionDB(); });
