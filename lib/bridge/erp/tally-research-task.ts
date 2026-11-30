import { shopDatasets, shopRequest, type ShopDataset, type ShopQuery } from "./tally-shop";

export const TALLY_RESEARCH_TASKS = ["tally.company_info", "tally.read_summary", "tally.read_collection"] as const;
export type TallyResearchTask = (typeof TALLY_RESEARCH_TASKS)[number];
export const MAX_WINDOW = 500;
export type TallyReadRef = { erpConnectionId: string; deviceId: string; companyGuid: string };
export type TallyReadTask = { kind: TallyResearchTask; ref: TallyReadRef; query: ShopQuery };

const guid = /^[A-Za-z0-9-]{1,100}$/;
const object = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);
const validId = (value: unknown): value is string => typeof value === "string" && guid.test(value);

export function parseTallyReadRef(value: unknown): TallyReadRef {
  if (!object(value) || !validId(value.erpConnectionId) || !validId(value.deviceId) || !validId(value.companyGuid))
    throw new Error("task must name the Bridge connection, device and company GUID");
  return { erpConnectionId: value.erpConnectionId, deviceId: value.deviceId, companyGuid: value.companyGuid };
}

export function parseTallyReadTask(kind: unknown, value: unknown): TallyReadTask {
  if (!TALLY_RESEARCH_TASKS.includes(kind as TallyResearchTask)) throw new Error("task kind is not an approved Tally research read");
  if (!object(value)) throw new Error("invalid task payload");
  const allowed = ["dataset", "from", "to", "asOf", "parent", "parentId", "erpConnectionId", "deviceId", "companyGuid"];
  if (Object.keys(value).some((key) => !allowed.includes(key))) throw new Error("unexpected Tally task field");
  const ref = parseTallyReadRef(value);
  const { asOf, parent, parentId } = value;
  const date = typeof asOf === "string" && /^\d{4}-\d{2}-\d{2}$/.test(asOf) ? new Date(asOf) : null;
  if (typeof asOf !== "string" || !date || !Number.isFinite(date.valueOf()) || date.toISOString().slice(0, 10) !== asOf || date.getUTCFullYear() < 1900) throw new Error("asOf must be a valid YYYY-MM-DD date");
  const dataset = kind === "tally.company_info" ? "company" : value.dataset;
  if (typeof dataset !== "string" || !Object.hasOwn(shopDatasets, dataset)) throw new Error("unknown Tally dataset");
  const from = value.from ?? 0, to = value.to ?? 0;
  if (typeof from !== "number" || typeof to !== "number" || !Number.isSafeInteger(from) || !Number.isSafeInteger(to) || from < 0 || to < from || to > 2_147_483_647)
    throw new Error("invalid MasterID window");
  const parented = dataset === "bills" || dataset === "batches";
  if (parented && (kind !== "tally.read_collection" || from !== 0 || to !== 0 || !validId(parentId) || typeof parent !== "string" || !parent || parent.length > 500))
    throw new Error("bills and batches require one parent GUID");
  if (!parented && (parent !== undefined || parentId !== undefined)) throw new Error("this dataset has no parent");
  if (kind === "tally.read_collection" && !parented && (to <= from || to - from > MAX_WINDOW))
    throw new Error("invalid bounded collection window");
  if (kind !== "tally.read_collection" && (from !== 0 || to !== 0)) throw new Error("unexpected MasterID window");
  if (kind === "tally.company_info" && value.dataset !== undefined && value.dataset !== "company") throw new Error("invalid company task");
  return {
    kind: kind as TallyResearchTask,
    ref,
    query: { dataset: dataset as ShopDataset, mode: kind === "tally.read_summary" ? "summary" : "page", from, to, asOf, ...(parented ? { parent: parent as string, parentId: parentId as string } : {}) },
  };
}

export function tallyTaskPayload(task: TallyReadTask) {
  const { dataset, from, to, asOf, parent, parentId } = task.query;
  return { ...task.ref, dataset, from, to, asOf, ...(parentId ? { parent, parentId } : {}) };
}

export function buildTallyResearchExport(task: TallyReadTask, company: string) {
  if (!company.trim()) throw new Error("A verified Tally company is required");
  return shopRequest(task.query, company, task.ref.companyGuid);
}
