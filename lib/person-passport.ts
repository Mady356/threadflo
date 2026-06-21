import type * as T from "@/lib/os-types";
import { formatHumanLabel } from "@/lib/os-format";
import { isMakerRole, isSupplierRole } from "@/lib/persona";

export type PersonPassportData = {
  businessGroup: T.BusinessGroup;
  companyEntities: T.CompanyEntity[];
  users: T.User[];
  parties: T.ExternalParty[];
  products: T.Product[];
  purchases: T.PurchaseEntry[];
  jobs: T.ProductionJob[];
  jobReceiveRecords: T.JobReceiveRecord[];
  movements: T.InventoryMovement[];
  saleEntries: T.SaleEntry[];
  interactions: T.CustomerInteraction[];
  accounting: T.AccountingTransaction[];
  boards: T.MessageBoard[];
  boardMessages: T.BoardMessage[];
  qcRecords: T.QCRecord[];
  personProfiles: T.PersonProfile[];
  personDocuments: T.PersonDocument[];
  personCapabilities: T.PersonCapability[];
  personAssignments: T.PersonAssignment[];
  personPerformanceSnapshots: T.PersonPerformanceSnapshot[];
};

export type PassportWorkItem = {
  id: string;
  label: string;
  detail: string;
  status: string;
  href?: string;
  due_date?: string | null;
};

export type PassportMetric = {
  label: string;
  value: string | number;
  tone?: "success" | "warning" | "danger" | "neutral" | "active";
};

type PassportWorkItemInternal = PassportWorkItem & { itemType: string };

const sensitiveDocumentTypes = new Set<T.PersonDocumentType>(["pan", "aadhaar", "contract"]);

function isOwnerLike(role: string) {
  return ["owner", "admin"].includes(role);
}

function canViewSensitiveDocument(viewerRole: string, isSelf: boolean, doc: T.PersonDocument) {
  if (!sensitiveDocumentTypes.has(doc.document_type)) return true;
  if (isSelf) return true;
  return isOwnerLike(viewerRole) || viewerRole === "accounts";
}

function metricTone(key: string, value: number | string | boolean | null): PassportMetric["tone"] {
  const lower = key.toLowerCase();
  if (lower.includes("overdue") || lower.includes("issues") || lower.includes("warning") || lower.includes("pending")) return Number(value) > 0 ? "danger" : "success";
  if (lower.includes("outstanding") || lower.includes("difference")) return Number(value) > 0 ? "warning" : "success";
  if (lower.includes("completed") || lower.includes("resolved") || lower.includes("sales")) return "success";
  return "neutral";
}

function formatMetricLabel(key: string) {
  return formatHumanLabel(key).replace("Gst", "GST");
}

function productTitle(products: T.Product[], productId?: string | null) {
  return products.find((product) => product.id === productId)?.title || productId || "Linked item";
}

function workQueueRank(item: PassportWorkItem) {
  const today = new Date().toISOString().slice(0, 10);
  if (item.due_date && item.due_date < today && !["completed", "cancelled", "received"].includes(item.status)) return 0;
  if (item.due_date === today) return 1;
  if (/blocked|pending|needs|correction|review/i.test(item.status)) return 2;
  if (/sale|customer|order/i.test(`${item.label} ${item.detail}`)) return 3;
  return 4;
}

export function sortPersonWorkQueue<TWorkItem extends PassportWorkItem>(items: TWorkItem[]): TWorkItem[] {
  return [...items].sort((a, b) => {
    const priority = workQueueRank(a) - workQueueRank(b);
    if (priority !== 0) return priority;
    if (a.due_date || b.due_date) return String(a.due_date || "9999-12-31").localeCompare(String(b.due_date || "9999-12-31"));
    return a.label.localeCompare(b.label);
  });
}

function viewerCanSeeWorkItem(viewerRole: string, isSelf: boolean, person: T.PersonProfile, itemType: string) {
  if (isOwnerLike(viewerRole)) return true;
  if (isSelf) return true;
  if (viewerRole === "accounts") return ["purchase", "sale", "payment", "accounting", "job_cost"].includes(itemType);
  if (viewerRole === "warehouse") return ["job", "movement", "purchase"].includes(itemType);
  if (viewerRole === "salesperson") return ["sale", "customer", "product"].includes(itemType);
  if (isMakerRole(viewerRole)) return person.role_category === "production_partner" && itemType === "job";
  if (isSupplierRole(viewerRole)) return person.role_category === "supplier_manufacturer" && ["purchase", "order"].includes(itemType);
  return itemType === "product";
}

export function getPersonPassport(data: PersonPassportData, personProfileId: string, viewerRole: string, viewerPersonId?: string | null) {
  const person = data.personProfiles.find((profile) => profile.id === personProfileId)
    || data.personProfiles.find((profile) => `person-${profile.linked_external_party_id}` === personProfileId)
    || data.personProfiles.find((profile) => `person-${profile.linked_user_id}` === personProfileId);
  if (!person) return null;
  const isSelf = Boolean(viewerPersonId && viewerPersonId === person.id);
  const linkedUser = person.linked_user_id ? data.users.find((user) => user.id === person.linked_user_id) || null : null;
  const linkedParty = person.linked_external_party_id ? data.parties.find((party) => party.id === person.linked_external_party_id) || null : null;
  const entity = person.entity_id ? data.companyEntities.find((item) => item.id === person.entity_id) || null : null;

  const assignedJobs = person.linked_external_party_id
    ? data.jobs.filter((job) => job.assigned_party_id === person.linked_external_party_id)
    : data.jobs.filter((job) => job.created_by === person.linked_user_id);
  const createdPurchases = data.purchases.filter((purchase) => purchase.created_by === person.linked_user_id || purchase.supplier_id === person.linked_external_party_id);
  const personMovements = data.movements.filter((movement) => movement.authorized_by === person.linked_user_id);
  const personSales = data.saleEntries.filter((sale) => sale.salesperson_id === person.linked_user_id || sale.customer_id === person.linked_external_party_id);
  const personInteractions = data.interactions.filter((interaction) => interaction.salesperson_id === person.linked_user_id || interaction.customer_id === person.linked_external_party_id);
  const receiveRecords = data.jobReceiveRecords.filter((record) => record.received_by === person.linked_user_id || assignedJobs.some((job) => job.id === record.job_id));
  const qcIssues = data.qcRecords.filter((qc) => assignedJobs.some((job) => job.id === qc.production_job_id) || qc.detected_by === person.linked_user_id);

  const workItems: PassportWorkItemInternal[] = [
    ...assignedJobs.map((job) => ({
      id: job.id,
      label: `${formatHumanLabel(job.stage)} job`,
      detail: productTitle(data.products, job.product_id),
      status: job.status,
      href: `/products/${job.product_id}`,
      due_date: job.due_date || null,
      itemType: "job",
    })),
    ...createdPurchases.map((purchase) => ({
      id: purchase.id,
      label: "Purchase entry",
      detail: `${linkedParty?.name || "Supplier"} · ${purchase.invoice_number || purchase.id}`,
      status: purchase.status,
      href: "/receive",
      due_date: purchase.invoice_date || null,
      itemType: "purchase",
    })),
    ...personMovements.map((movement) => ({
      id: movement.id,
      label: "Stock movement",
      detail: productTitle(data.products, movement.product_id),
      status: movement.movement_type,
      href: `/products/${movement.product_id}`,
      due_date: movement.created_at.slice(0, 10),
      itemType: "movement",
    })),
    ...personSales.map((sale) => ({
      id: sale.id,
      label: "Sale",
      detail: `${sale.invoice_number || sale.id} · Rs ${sale.total.toLocaleString("en-IN")}`,
      status: sale.status,
      href: "/sales",
      due_date: sale.sale_date,
      itemType: "sale",
    })),
  ].filter((item) => viewerCanSeeWorkItem(viewerRole, isSelf, person, item.itemType));

  const linkedProductIds = new Set<string>();
  assignedJobs.forEach((job) => linkedProductIds.add(job.product_id));
  createdPurchases.forEach((purchase) => data.products.filter((product) => product.supplier_id === purchase.supplier_id).forEach((product) => linkedProductIds.add(product.id)));
  personSales.forEach((sale) => data.interactions.filter((interaction) => interaction.salesperson_id === sale.salesperson_id).forEach((interaction) => linkedProductIds.add(interaction.product_id)));
  personInteractions.forEach((interaction) => linkedProductIds.add(interaction.product_id));
  data.products.filter((product) => product.supplier_id === person.linked_external_party_id).forEach((product) => linkedProductIds.add(product.id));

  const linkedProducts = Array.from(linkedProductIds)
    .map((productId) => data.products.find((product) => product.id === productId))
    .filter((product): product is T.Product => Boolean(product));

  const latestSnapshot = data.personPerformanceSnapshots
    .filter((snapshot) => snapshot.person_profile_id === person.id)
    .sort((a, b) => b.period_end.localeCompare(a.period_end))[0] || null;

  const computedMetrics: PassportMetric[] = [
    { label: "Current work", value: assignedJobs.filter((job) => !["completed", "cancelled"].includes(job.status)).length, tone: "active" },
    { label: "Overdue", value: assignedJobs.filter((job) => job.due_date && job.due_date < new Date().toISOString().slice(0, 10) && !["completed", "cancelled"].includes(job.status)).length, tone: "danger" },
    { label: "Completed", value: assignedJobs.filter((job) => job.status === "completed").length + receiveRecords.length, tone: "success" },
    { label: "Quality issues", value: qcIssues.length, tone: qcIssues.length ? "warning" : "success" },
  ];

  const snapshotMetrics: PassportMetric[] = latestSnapshot
    ? Object.entries(latestSnapshot.metrics).map(([key, value]) => ({
      label: formatMetricLabel(key),
      value: typeof value === "number" ? value.toLocaleString("en-IN") : String(value ?? "-"),
      tone: metricTone(key, value),
    }))
    : [];

  const financialRows = [
    ...data.accounting.filter((row) => {
      if (person.linked_external_party_id && linkedParty) return row.credit_account === linkedParty.name || row.debit_account === linkedParty.name;
      if (person.linked_user_id && linkedUser) return row.related_entity_id === person.linked_user_id || row.credit_account === linkedUser.name || row.debit_account === linkedUser.name;
      return false;
    }),
    ...assignedJobs.flatMap((job) => data.accounting.filter((row) => row.related_entity_id === job.id)),
    ...personSales.flatMap((sale) => data.accounting.filter((row) => row.related_entity_id === sale.id)),
  ];

  const paymentSummary = {
    outstanding: financialRows.filter((row) => row.export_status === "not_exported").reduce((sum, row) => sum + row.amount, 0),
    rows: financialRows,
  };

  const board = linkedParty ? data.boards.find((item) => item.external_party_id === linkedParty.id) || null : null;
  const messages = board ? data.boardMessages.filter((message) => message.board_id === board.id) : data.boardMessages.filter((message) => message.sender_user_id === person.linked_user_id);
  const activity = data.personAssignments.filter((assignment) => assignment.person_profile_id === person.id);
  const documents = data.personDocuments
    .filter((doc) => doc.person_profile_id === person.id)
    .filter((doc) => canViewSensitiveDocument(viewerRole, isSelf, doc));

  return {
    person,
    linkedUser,
    linkedParty,
    entity,
    isSelf,
    capabilities: data.personCapabilities.filter((capability) => capability.person_profile_id === person.id),
    documents,
    currentWork: sortPersonWorkQueue(workItems),
    performance: snapshotMetrics.length ? snapshotMetrics : computedMetrics,
    computedMetrics,
    payments: paymentSummary,
    linkedProducts,
    messages,
    activity,
    sections: {
      showCurrentWork: true,
      showPerformance: isOwnerLike(viewerRole) || isSelf || viewerRole === "accounts",
      showPayments: isOwnerLike(viewerRole) || viewerRole === "accounts" || isSelf,
      showLinkedProducts: true,
      showMessages: isOwnerLike(viewerRole) || isSelf || ["warehouse", "salesperson", "accounts"].includes(viewerRole),
      showDocuments: documents.length > 0,
    },
  };
}

export function getPersonWorkQueue(data: PersonPassportData, personProfileId: string, viewerRole = "owner", viewerPersonId?: string | null) {
  return getPersonPassport(data, personProfileId, viewerRole, viewerPersonId)?.currentWork || [];
}
