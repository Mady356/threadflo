import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { applyProduction, blankJob, charges, materialRemaining, payable, quotedCharges, type Command, type Context, type Job, type Stock } from "../lib/production/workspace";
import { expectedOutputs, followMaterials, outputsFitMaterial, receiptEdit } from "../lib/production/receive-draft";
import { jobDaysLate, jobHomeGroups } from "../lib/production/presentation";
import { transferEffects, transferOutstanding, type Transfer } from "../lib/production/transfers";
import { transferAcknowledgement, transferIntentHash, validTransferIntent } from "../lib/production/transfer-intent";

const id = (n: number) => `97000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const entity = id(1), godown = id(2), karigar = id(3), kurta = id(4), dupatta = id(5), order = id(6), group = id(7), kurtaItem = id(8), dupattaItem = id(9), lining = id(10), madeKurta = id(11), madeDupatta = id(12);
const now = "2026-12-25T06:00:00.000Z";
const instructions = { text: "Gold motifs", version: 1, attachmentIds: [] };
const stock = (n: number, product: string, quantity: number, unit = "pcs", metadata = {}): Stock => ({ id: id(n), product_id: product, company_entity_id: entity, location_id: godown, quantity, status: "in_stock", sku: `S${n}`, metadata: { unit, ...metadata } });
const products = [kurta, dupatta, lining, madeKurta, madeDupatta].map((id, index) => ({ id, title: ["Kurta", "Dupatta", "Lining", "Embroidered kurta", "Tasselled dupatta"][index], business_product_code: `P${index}` }));
function context(stocks: Stock[], role = "production"): Context {
  return { now, actor: role === "owner" ? id(90) : id(91), actorName: role === "owner" ? "Owner" : "Asha", role, stocks, products, locations: [godown], locationEntities: { [godown]: entity }, workers: [karigar] };
}
let stocks: Stock[] = [];
let job: Job;
function apply(action: Command["action"], payload: Record<string, any> = {}, role = "production", document?: Job) {
  const effect = applyProduction(document ? null : job, { id: (document || job).id, operationId: randomUUID(), revision: document ? 0 : job.revision, action, payload, ...(document ? { document } : {}) }, context(stocks, role), randomUUID);
  const rows = new Map(stocks.map((row) => [row.id, row]));
  effect.stocks.forEach(({ after }) => rows.set(after.id, after));
  stocks = [...rows.values()];
  job = effect.job!;
  return effect;
}
function issued(inputs: Job["inputs"], quote?: Job["quote"], plan = { kurta: 10, dupatta: 6 }) {
  const draft = blankJob(randomUUID(), entity, now);
  Object.assign(draft, { worker: karigar, process: "Embroidery", source: godown, due: "2026-12-22", receiptMode: "grouped", receiptReconciliation: "incremental", receiptWorkflowVersion: 2, inputs, ...(quote ? { quote } : {}),
    orderGroups: [{ id: group, orderId: order, orderRevision: 1, snapshot: { id: order, entity, reference: "PRD-101", name: "Meera", workType: "Embroidery", due: "", revision: 1, status: "planned", items: [
      { id: kurtaItem, description: "Embroidered kurta", productId: madeKurta, quantity: plan.kurta, unit: "pcs", instructions },
      { id: dupattaItem, description: "Tasselled dupatta", productId: madeDupatta, quantity: plan.dupatta, unit: "pcs", instructions }] } }] });
  apply("save", {}, "production", draft);
  apply("issue");
}
const input = (n: number, product: string, item: string, quantity: number, unit = "pcs") => ({ id: id(n + 100), stockId: id(n), productId: product, name: product === kurta ? "Cotton kurta" : product === dupatta ? "Red dupatta" : "Lining", code: "", unit, quantity, used: 0, unused: 0, scrap: 0, loss: 0, orderGroupId: group, orderItemId: item });
const physical = () => stocks.filter((row) => !["archived"].includes(row.status)).reduce((sum, row) => sum + row.quantity, 0);
const receive = (edit: ReturnType<typeof receiptEdit>, extra: Record<string, any> = {}) => ({
  version: 2, location: godown, ...extra,
  materials: edit.materials.map((row) => ({ inputId: row.inputId, used: Number(row.used), unused: Number(row.unused), allocations: [{ location: godown, quantity: Number(row.unused) }], ...(row.lost ? { lost: Number(row.lost), lossReason: row.lossReason } : {}) })),
  outputs: edit.outputs.filter((row) => Number(row.quantity)).map((row) => ({ ...row, quantity: Number(row.quantity), allocations: [{ location: godown, quantity: Number(row.quantity) }] })),
});
const reset = () => { stocks = [stock(20, kurta, 6), stock(21, dupatta, 4), stock(22, lining, 20, "m")]; };

async function main() {
  // Expected items are filled in from what this job holds, not the whole order.
  reset();
  issued([input(20, kurta, kurtaItem, 6), input(21, dupatta, dupattaItem, 4)]);
  assert.deepEqual(expectedOutputs(job).map((row) => row.expected), [6, 4], "6 of 10 planned kurtas were given to this karigar");
  let edit = receiptEdit(job);
  assert.deepEqual(edit.outputs.map((row) => row.quantity), ["6", "4"]);
  assert.deepEqual(edit.outputs.map((row) => row.productId), [madeKurta, madeDupatta], "The planned finished items are filled in");
  const same = structuredClone(job);
  same.orderGroups![0].snapshot.items[0].productId = kurta;
  assert.deepEqual(receiptEdit(same).outputs.map((row) => row.productId), ["", madeDupatta], "Staff choose the finished item when the plan only names the item given out");
  assert.deepEqual(edit.materials.map((row) => row.used), ["6", "4"]);
  edit.outputs[0].quantity = "3"; edit.outputs[0].touched = true; followMaterials(job, edit);
  assert.equal(edit.materials[0].used, "3", "Used follows the received pieces");
  edit.materials[0].used = "4"; edit.materials[0].touched = true; edit.outputs[0].quantity = "2"; followMaterials(job, edit);
  assert.equal(edit.materials[0].used, "4", "A quantity staff typed is never changed for them");

  // One kurta spoiled: anyone on the job may record it with a reason.
  edit = receiptEdit(job);
  Object.assign(edit.materials[0], { lost: "1", lossReason: "Spoiled in work" });
  outputsFitMaterial(job, edit, job.inputs[0]); followMaterials(job, edit);
  assert.deepEqual([edit.outputs[0].quantity, edit.materials[0].used], ["5", "5"], "A spoiled piece is neither received nor used");
  const before = structuredClone({ job, stocks });
  let effect = apply("receive", receive(edit, { quote: { rate: 180, basis: "accepted", note: "Asked after finishing" } }));
  assert.equal(job.status, "completed"); assert.equal(job.inputs[0].loss, 1); assert.equal(materialRemaining(job.inputs[0]), 0);
  assert.deepEqual([job.writeOffs![0].reason, job.writeOffs![0].byName, job.writeOffs![0].quantity], ["Spoiled in work", "Asha", 1]);
  assert.equal(stocks.filter((row) => row.metadata.condition === "lost").reduce((sum, row) => sum + row.quantity, 0), 1);
  assert.equal(physical() - 20, 9, "Nine finished pieces are in stock, the spoiled one is not");
  assert((effect.receipt!.workspace_lines as any[]).some((row) => row.kind === "lost" && row.reason === "Spoiled in work"));

  // The rate: anyone writes what he asked for, only the owner side makes it payable.
  assert.equal(job.quote!.rate, 180); assert.equal(job.quote!.byName, "Asha"); assert.equal(quotedCharges(job), 1620);
  assert.equal(charges(job), null); assert.equal(payable(job), null, "An asked rate is not payable");
  assert.throws(() => apply("rate", { rate: { ...job.rate, status: "agreed", rate: 180, basis: "accepted", due: "acceptance" } }), /manager must agree/);
  apply("rate", { rate: { ...job.rate, status: "agreed", rate: 170, basis: "accepted", due: "acceptance" } }, "owner");
  assert.equal(job.quote, undefined); assert.equal(payable(job), 1530, "The owner's rate decides, for the 9 pieces received");
  assert.throws(() => apply("quote_rate", { rate: 200, basis: "accepted" }), /already approved/);

  // Invalid losses change nothing.
  ({ job, stocks } = structuredClone(before));
  const line = (value: object) => ({ inputId: job.inputs[0].id, quantity: 1, reason: "Lost by karigar", ...value });
  assert.throws(() => apply("write_off_material", line({ quantity: 7 })), /more than what is still with/);
  assert.throws(() => apply("write_off_material", line({ reason: "" })), /Choose why/);
  assert.throws(() => apply("write_off_material", line({ quantity: 0.5 })), /whole quantities/);
  assert.throws(() => apply("receive", receive({ ...receiptEdit(job), materials: receiptEdit(job).materials.map((row, index) => index ? row : { ...row, lost: "1", lossReason: "Spoiled in work" }) })), /more than what is still/);
  assert.throws(() => apply("quote_rate", { rate: 0, basis: "accepted" }), /Enter the rate/);
  assert.throws(() => apply("quote_rate", { rate: "", basis: "accepted" }), /Enter the rate/);
  assert.deepEqual({ job, stocks }, before);

  // From the job page: losing everything closes the job with nothing made.
  apply("write_off_material", line({ quantity: 6, note: "Lost in the move" }));
  assert.equal(job.status, "active");
  apply("write_off_material", { inputId: job.inputs[1].id, quantity: 4, reason: "Lost by karigar" });
  assert.equal(job.status, "completed"); assert.equal(physical(), 20); assert.equal(job.writeOffs!.length, 2);
  assert.throws(() => apply("write_off_material", line({})), /already complete/);

  // A customer's own item is never written off by production.
  reset(); stocks[0].metadata.ownership = "customer";
  issued([input(20, kurta, kurtaItem, 6)]);
  assert.throws(() => apply("write_off_material", line({})), /belongs to a customer/);

  // Rate agreed before the work; a draft cannot carry someone else's name.
  reset();
  issued([input(20, kurta, kurtaItem, 6)], { rate: 1000, basis: "fixed", by: "someone-else", byName: "Someone else", at: "2020-01-01" });
  assert.deepEqual([job.quote!.by, job.quote!.byName, job.quote!.at], [id(91), "Asha", now]);
  apply("rate", { rate: { ...job.rate, status: "agreed", rate: 1000, basis: "fixed", due: "completion" } }, "owner");
  assert.equal(payable(job), 0, "Nothing is due before the work is back");
  apply("receive", receive(receiptEdit(job)));
  assert.equal(payable(job), 1000);

  // Metres are not guessed for a part delivery.
  reset();
  issued([input(22, lining, kurtaItem, 20, "m")], undefined, { kurta: 4, dupatta: 1 });
  edit = receiptEdit(job);
  assert.deepEqual([edit.outputs[0].quantity, edit.materials[0].used], ["4", "20"]);
  edit.outputs[0].quantity = "3"; followMaterials(job, edit);
  assert.equal(edit.materials[0].used, "", "Staff enter the metres used themselves");

  // Home: longest late first.
  const at = (n: number, due: string, status: Job["status"] = "active") => ({ ...blankJob(id(n), entity, now), due, status });
  const groups = jobHomeGroups([at(50, "2026-12-28"), at(51, "2026-12-24"), at(52, "2026-12-22"), at(53, "2026-12-01", "completed"), at(54, "")], "2026-12-25");
  assert.deepEqual(groups.late.map((row) => row.id), [id(52), id(51)]); assert.equal(groups.open.length, 3);
  assert.equal(jobDaysLate(at(55, "2026-12-22"), "2026-12-25"), 3); assert.equal(jobDaysLate(at(56, "2026-12-25"), "2026-12-25"), 0);

  // A transfer piece that never arrives.
  const pieces = [60, 61].map((n) => ({ ...stock(n, kurta, 1), barcode: `CK-${n}`, status: "in_transit", metadata: { unit: "pcs", transferId: id(70), transferOriginalStatus: "in_stock", physicalIdentityVersion: 1 } }));
  const transfer: Transfer = { id: id(70), entity, reference: "TR-105", revision: 2, status: "in_transit", from: godown, to: id(71), date: "2026-12-20", createdBy: id(91), createdAt: now, updatedAt: now,
    lines: pieces.map((piece, index) => ({ id: id(80 + index), stockId: id(84 + index), custodyId: piece.id, productId: kurta, name: "Kurta", code: "P0", unit: "pcs", quantity: 1, received: 0 })) };
  const operation = randomUUID(), writeOff = { reason: "Lost on the way", note: "Checked with driver", lines: [{ id: id(80), quantity: 1 }] };
  const write = (lines = writeOff.lines, reason = writeOff.reason, rows: Stock[] = pieces) => transferEffects(transfer, transfer, "write_off", [], rows, id(91), operation, now, randomUUID, undefined, { ...writeOff, reason, lines }, "Asha");
  const { document, effect: moved } = write();
  assert.equal(document.status, "in_transit", "The other piece is still on the way"); assert.equal(transferOutstanding(document.lines[0]), 0);
  assert.deepEqual([document.writeOffs![0].actorName, document.writeOffs![0].reason, document.lines[0].received], ["Asha", "Lost on the way", 0]);
  assert.equal(moved.movements[0].to_location_id, undefined); assert(moved.stocks.every((row) => row.after.status === "archived"));
  assert.equal(write([{ id: id(80), quantity: 1 }, { id: id(81), quantity: 1 }]).document.status, "arrived");
  assert.throws(() => write([{ id: id(80), quantity: 2 }]), /more than what is still/); assert.throws(() => write(undefined, ""), /Choose why/);
  assert.throws(() => write(undefined, undefined, pieces.map((row) => ({ ...row, metadata: { ...row.metadata, transferOriginalStatus: "reserved" } }))), /customer order/);
  const request = { entity, operation, action: "write_off" as const, document: transfer, writeOff };
  // The intent validator accepts only real UUIDs, as the browser creates.
  assert(validTransferIntent(request)); assert(!validTransferIntent({ ...request, writeOff: { ...writeOff, reason: "" } }));
  const hash = await transferIntentHash(request), reply = { version: 1, entity, operation, requestHash: hash, document };
  assert(transferAcknowledgement(reply, request, hash));
  assert.equal(transferAcknowledgement({ ...reply, document: { ...document, lines: document.lines.map((row) => ({ ...row, writtenOff: 1 })) } }, request, hash), null, "A reply that wrote off more is refused");
  console.log("PASS write-offs, karigar's rate, expected items and late jobs");
}
void main().catch((error) => { console.error(error); process.exit(1); });
