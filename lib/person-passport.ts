import { businessDateOf, businessToday } from "@/lib/threadflo/business-calendar";
import type * as T from "@/lib/os-types";
import { formatHumanLabel } from "@/lib/os-format";

export type PersonPassportData = {
  businessGroup: T.BusinessGroup;
  companyEntities: T.CompanyEntity[];
  users: T.User[];
  parties: T.ExternalParty[];
  products: T.Product[];
  productVersions?: T.ProductVersion[];
  purchases: T.PurchaseEntry[];
  purchaseLines?: T.PurchaseLineItem[];
  purchaseReturns?: T.PurchaseReturn[];
  jobs: T.ProductionJob[];
  jobIssueSlips?: T.JobIssueSlip[];
  jobIssueLineItems?: T.JobIssueLineItem[];
  jobReceives?: T.JobReceive[];
  jobReceiveLines?: T.JobReceiveLine[];
  jobReceiveRecords: T.JobReceiveRecord[];
  movements: T.InventoryMovement[];
  saleEntries: T.SaleEntry[];
  saleLines?: T.SaleLineItem[];
  salesReturns?: T.SalesReturn[];
  interactions: T.CustomerInteraction[];
  customerPassports?: T.CustomerPassport[];
  customerCarts?: T.CustomerCart[];
  customerCartItems?: T.CustomerCartItem[];
  discountRequests?: T.DiscountRequest[];
  accounting: T.AccountingTransaction[];
  boards: T.MessageBoard[];
  boardMessages: T.BoardMessage[];
  qcRecords: T.QCRecord[];
  personProfiles: T.PersonProfile[];
  personDocuments: T.PersonDocument[];
  personCapabilities: T.PersonCapability[];
  personAssignments: T.PersonAssignment[];
  personPerformanceSnapshots: T.PersonPerformanceSnapshot[];
  activity?: T.ActivityLog[];
};

export type ProfileContextKind = "supplier" | "production" | "sales" | "customer" | "staff" | "owner" | "accounts" | "warehouse" | "general";
export type AttentionTone = "urgent" | "warning" | "neutral";

export type ProfileOperationalWorkItem = {
  id: string;
  title: string;
  detail: string;
  status: string;
  href?: string;
  productId?: string | null;
  productCode?: string | null;
  productName?: string | null;
  recordLabel?: string;
  dueDate?: string | null;
  attention?: string | null;
  kind: "job" | "purchase" | "sale" | "inventory" | "customer" | "document" | "payment" | "assignment" | "qc";
};

export type ProfileAssignedProduct = {
  id: string;
  name: string;
  code: string;
  stage: string;
  status: string;
  href: string;
  relationship: string;
};

export type ProfileOwnerAttentionItem = {
  id: string;
  label: string;
  detail: string;
  tone: AttentionTone;
  href?: string;
};

export type ProfileDocumentPaymentItem = {
  id: string;
  label: string;
  detail: string;
  status: string;
  amount?: number | null;
  href?: string;
};

export type ProfileHistoryEvent = {
  id: string;
  label: string;
  detail: string;
  createdAt: string;
  href?: string;
};

export type ProfileOperationalContext = {
  person: T.PersonProfile;
  linkedUser: T.User | null;
  linkedParty: T.ExternalParty | null;
  entity: T.CompanyEntity | null;
  kind: ProfileContextKind;
  roleLabel: string;
  locationLabel: string;
  contactLabel: string;
  profileCode: string;
  capabilities: T.PersonCapability[];
  documents: T.PersonDocument[];
  currentWork: ProfileOperationalWorkItem[];
  assignedProducts: ProfileAssignedProduct[];
  documentsAndPayments: ProfileDocumentPaymentItem[];
  historyEvents: ProfileHistoryEvent[];
  ownerAttention: ProfileOwnerAttentionItem[];
  primaryResponsibility: string;
  searchText: string;
};

type ContextArgs = {
  data: PersonPassportData;
  personProfileId: string;
  viewerRole?: string;
  viewerPersonId?: string | null;
};

export type PassportWorkItem = ProfileOperationalWorkItem;

function todayIso() {
  return businessToday();
}

function isOpenJob(job: T.ProductionJob) {
  return !["completed", "cancelled"].includes(job.status);
}

function isOpenIssueLine(line: T.JobIssueLineItem) {
  return !["received", "cancelled", "rejected"].includes(line.status);
}

function productCode(product?: T.Product | null) {
  return product?.business_product_code || product?.barcode_value || product?.barcode || product?.palki_sku || product?.id || "No code";
}

function productStage(product?: T.Product | null, versions: T.ProductVersion[] = []) {
  const current = versions
    .filter((version) => version.product_passport_id === product?.id)
    .sort((a, b) => b.version_number - a.version_number)[0];
  return current ? formatHumanLabel(current.stage) : formatHumanLabel(product?.status || "unknown");
}

function compactDate(value?: string | null) {
  return value ? value.slice(0, 10) : "No date";
}

function getKind(person: T.PersonProfile, party: T.ExternalParty | null): ProfileContextKind {
  const partyType = String(person.metadata?.party_type || person.metadata?.external_party_type || party?.party_type || "");
  const role = person.role_label.toLowerCase();
  if (partyType === "supplier" || partyType === "manufacturer" || person.role_category === "supplier_manufacturer") return "supplier";
  if (["karigar", "tailor", "dyer", "finisher", "embroiderer", "jobber", "external_workshop", "manufacturer"].includes(partyType) || person.role_category === "production_partner") return "production";
  if (partyType === "customer" || role === "customer") return "customer";
  if (person.role_category === "salesperson" || role.includes("sales")) return "sales";
  if (person.role_category === "warehouse" || role.includes("warehouse")) return "warehouse";
  if (person.role_category === "accounts" || role.includes("account")) return "accounts";
  if (person.role_category === "owner" || ["owner", "admin", "manager"].includes(role)) return "owner";
  if (person.linked_user_id) return "staff";
  return "general";
}

function findPerson(data: PersonPassportData, id: string) {
  return data.personProfiles.find((profile) => profile.id === id)
    || data.personProfiles.find((profile) => profile.linked_external_party_id === id)
    || data.personProfiles.find((profile) => `person-${profile.linked_external_party_id}` === id)
    || data.personProfiles.find((profile) => `person-${profile.linked_user_id}` === id)
    || null;
}

function rankWork(item: ProfileOperationalWorkItem) {
  const today = todayIso();
  if (item.dueDate && item.dueDate < today && !/complete|cancel|received|confirmed/i.test(item.status)) return 0;
  if (item.attention) return 1;
  if (item.dueDate === today) return 2;
  if (/pending|review|correction|open|requested/i.test(item.status)) return 3;
  return 4;
}

export function sortPersonWorkQueue<TWorkItem extends ProfileOperationalWorkItem>(items: TWorkItem[]): TWorkItem[] {
  return [...items].sort((a, b) => {
    const ranked = rankWork(a) - rankWork(b);
    if (ranked !== 0) return ranked;
    return String(a.dueDate || "9999-12-31").localeCompare(String(b.dueDate || "9999-12-31"));
  });
}

function uniqueProducts(items: ProfileAssignedProduct[]) {
  const seen = new Set<string>();
  return items.filter((item) => {
    if (seen.has(item.id)) return false;
    seen.add(item.id);
    return true;
  });
}

export function getProfileOwnerAttentionItems(context: Pick<ProfileOperationalContext, "currentWork" | "documents" | "documentsAndPayments">): ProfileOwnerAttentionItem[] {
  const items: ProfileOwnerAttentionItem[] = [];
  context.currentWork.forEach((work) => {
    if (work.attention) {
      items.push({ id: `work-${work.id}`, label: work.attention, detail: work.detail, tone: work.attention.toLowerCase().includes("overdue") ? "urgent" : "warning", href: work.href });
    }
  });
  context.documents.filter((doc) => !doc.verified).forEach((doc) => {
    items.push({ id: `doc-${doc.id}`, label: `${formatHumanLabel(doc.document_type)} needs verification`, detail: doc.document_number || "Document number not recorded", tone: "warning" });
  });
  context.documentsAndPayments.filter((row) => /pending|not exported|review|requested/i.test(row.status)).forEach((row) => {
    items.push({ id: `pay-${row.id}`, label: row.label, detail: row.detail, tone: row.status.toLowerCase().includes("not exported") ? "warning" : "neutral", href: row.href });
  });
  const seen = new Set<string>();
  return items.filter((item) => {
    const key = `${item.label}-${item.detail}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function getProfilePrimaryCurrentResponsibility(context: Pick<ProfileOperationalContext, "currentWork" | "ownerAttention" | "kind">): string {
  if (context.ownerAttention.length) return context.ownerAttention[0].label;
  const first = context.currentWork[0];
  if (first) return `${first.title} - ${first.detail}`;
  if (context.kind === "supplier") return "No current supplier activity.";
  if (context.kind === "customer") return "No current customer activity.";
  return "No current work assigned.";
}

export function getProfileOperationalContext({ data, personProfileId }: ContextArgs): ProfileOperationalContext | null {
  let person = findPerson(data, personProfileId);
  if (!person) {
    // Owner panels and Master links often pass ExternalParty ids. Synthesize a read-only profile so supplier/worker deep-links are not dead ends.
    const party = data.parties.find((item) => item.id === personProfileId);
    if (!party) return null;
    const role_category: T.PersonRoleCategory =
      party.party_type === "supplier" || party.party_type === "manufacturer"
        ? "supplier_manufacturer"
        : party.party_type === "customer"
          ? "salesperson"
          : "production_partner";
    person = {
      id: `person-${party.id}`,
      linked_user_id: null,
      linked_external_party_id: party.id,
      business_group_id: data.businessGroup.id,
      name: party.name,
      photo_url: null,
      phone: party.phone || null,
      role_label: party.party_type,
      role_category,
      role_preset: party.party_type === "supplier" ? "supplier" : "external_worker",
      profile_type:
        party.party_type === "customer"
          ? "customer"
          : party.party_type === "supplier" || party.party_type === "manufacturer"
            ? "supplier"
            : "external_worker",
      entity_id: data.companyEntities[0]?.id || null,
      access_level: "relationship_record",
      status: "active",
      joined_or_added_date: (party.created_at || "").slice(0, 10),
      notes: party.notes,
      payment_terms: null,
      metadata: { synthesized_from_party: true, party_type: party.party_type },
      created_at: party.created_at,
      updated_at: party.created_at,
    };
  }

  const linkedUser = person.linked_user_id ? data.users.find((user) => user.id === person.linked_user_id) || null : null;
  const linkedParty = person.linked_external_party_id ? data.parties.find((party) => party.id === person.linked_external_party_id) || null : null;
  const entity = person.entity_id ? data.companyEntities.find((item) => item.id === person.entity_id) || null : null;
  const kind = getKind(person, linkedParty);
  const versions = data.productVersions || [];
  const purchaseLines = data.purchaseLines || [];
  const saleLines = data.saleLines || [];
  const purchaseReturns = data.purchaseReturns || [];
  const jobIssueSlips = data.jobIssueSlips || [];
  const jobIssueLineItems = data.jobIssueLineItems || [];
  const customerCarts = data.customerCarts || [];
  const customerCartItems = data.customerCartItems || [];
  const discountRequests = data.discountRequests || [];
  const salesReturns = data.salesReturns || [];

  const assignedJobs = linkedParty
    ? data.jobs.filter((job) => job.assigned_party_id === linkedParty.id)
    : linkedUser
      ? data.jobs.filter((job) => job.created_by === linkedUser.id)
      : [];
  const openJobs = assignedJobs.filter(isOpenJob);
  const openJobProductIds = new Set(openJobs.map((job) => job.product_id));

  const issuedSlipLines = jobIssueLineItems.filter((line) => {
    const slip = jobIssueSlips.find((item) => item.id === line.job_issue_id);
    return Boolean(slip && linkedParty && slip.issued_to_party_id === linkedParty.id && isOpenIssueLine(line));
  });

  const createdPurchases = data.purchases.filter((purchase) => purchase.created_by === linkedUser?.id || purchase.supplier_id === linkedParty?.id);
  const activePurchases = createdPurchases.filter((purchase) => purchase.status !== "confirmed" && purchase.status !== "cancelled");
  const supplierPurchaseLines = linkedParty
    ? purchaseLines.filter((line) => createdPurchases.some((purchase) => purchase.id === line.purchase_entry_id))
    : [];

  const personSales = data.saleEntries.filter((sale) => sale.salesperson_id === linkedUser?.id || sale.customer_id === linkedParty?.id);
  const openSales = personSales.filter((sale) => !["confirmed", "returned", "cancelled"].includes(sale.status));
  const personInteractions = data.interactions.filter((interaction) => interaction.salesperson_id === linkedUser?.id || interaction.customer_id === linkedParty?.id || interaction.customer_passport_id === linkedParty?.id);
  const customerPassport = linkedParty ? (data.customerPassports || []).find((passport) => passport.customer_id === linkedParty.id || passport.id === linkedParty.id) || null : null;
  const activeCustomerCarts = customerPassport ? customerCarts.filter((cart) => cart.customer_passport_id === customerPassport.id && cart.status === "active") : [];

  const workItems: ProfileOperationalWorkItem[] = [];

  openJobs.forEach((job) => {
    const product = data.products.find((item) => item.id === job.product_id) || null;
    const overdue = Boolean(job.due_date && job.due_date < todayIso());
    const slip = jobIssueSlips.find((item) => item.job_id === job.id || item.product_id === job.product_id) || null;
    workItems.push({
      id: job.id,
      title: `${formatHumanLabel(job.stage)} work`,
      detail: product ? `${productCode(product)} - ${product.title}` : "Product not found",
      status: formatHumanLabel(job.status),
      href: product ? `/products/${product.id}?source=profile&tab=production` : "/production",
      productId: product?.id || null,
      productCode: productCode(product),
      productName: product?.title || null,
      recordLabel: slip?.slip_number || `Job ${job.id}`,
      dueDate: job.due_date || null,
      attention: overdue ? "Overdue production work" : job.status === "correction_needed" ? "Correction required" : null,
      kind: "job",
    });
  });

  issuedSlipLines.forEach((line) => {
    const product = data.products.find((item) => item.id === line.product_passport_id) || null;
    const slip = jobIssueSlips.find((item) => item.id === line.job_issue_id) || null;
    const overdue = Boolean(slip?.expected_return_date && slip.expected_return_date < todayIso());
    workItems.push({
      id: line.id,
      title: `${formatHumanLabel(line.expected_next_stage)} line`,
      detail: product ? `${productCode(product)} - ${line.item_name}` : line.item_name,
      status: formatHumanLabel(line.status),
      href: product ? `/products/${product.id}?source=profile&tab=production` : `/production?jobIssueId=${line.job_issue_id}`,
      productId: product?.id || null,
      productCode: productCode(product),
      productName: product?.title || line.item_name,
      recordLabel: slip?.slip_number || `Issue ${line.job_issue_id}`,
      dueDate: slip?.expected_return_date || null,
      attention: overdue ? "Issue slip overdue" : null,
      kind: "job",
    });
  });

  activePurchases.forEach((purchase) => {
    const pendingLines = purchaseLines.filter((line) => line.purchase_entry_id === purchase.id && !["mapped", "split", "ignored"].includes(line.mapping_status || "needs_review"));
    workItems.push({
      id: purchase.id,
      title: "Purchase invoice",
      detail: `${linkedParty?.name || "Supplier"} - ${purchase.invoice_number || purchase.id}`,
      status: formatHumanLabel(purchase.status),
      href: `/purchase?invoiceId=${purchase.id}`,
      recordLabel: purchase.invoice_number || purchase.id,
      dueDate: purchase.invoice_date || businessDateOf(purchase.created_at),
      attention: pendingLines.length ? "Invoice mapping needs review" : purchase.status === "pending_review" ? "Purchase needs review" : null,
      kind: "purchase",
    });
  });

  openSales.forEach((sale) => {
    workItems.push({
      id: sale.id,
      title: "Open sale",
      detail: `${sale.customer_name || linkedParty?.name || "Customer"} - Rs ${Math.round(sale.total).toLocaleString("en-IN")}`,
      status: formatHumanLabel(sale.status),
      href: `/sales?customerId=${sale.customer_passport_id || sale.customer_id || ""}`,
      recordLabel: sale.invoice_number || sale.id,
      dueDate: sale.sale_date,
      attention: sale.discount_approval_status === "requested" ? "Discount approval requested" : null,
      kind: "sale",
    });
  });

  activeCustomerCarts.forEach((cart) => {
    const items = customerCartItems.filter((item) => item.customer_cart_id === cart.id && item.status === "active");
    if (!items.length) return;
    workItems.push({
      id: cart.id,
      title: "Active customer cart",
      detail: `${items.length} product${items.length === 1 ? "" : "s"} under consideration`,
      status: formatHumanLabel(cart.status),
      href: `/sales/cart?cartId=${cart.id}`,
      dueDate: businessDateOf(cart.updated_at),
      kind: "customer",
    });
  });

  data.personAssignments.filter((assignment) => assignment.person_profile_id === person.id && !assignment.completed_at && !["closed", "cancelled", "done"].includes(assignment.status)).forEach((assignment) => {
    workItems.push({
      id: assignment.id,
      title: formatHumanLabel(assignment.assignment_type),
      detail: `${formatHumanLabel(assignment.linked_entity_type)} ${assignment.linked_entity_id}`,
      status: formatHumanLabel(assignment.status),
      href: assignment.linked_entity_type === "product" ? `/products/${assignment.linked_entity_id}?source=profile` : undefined,
      dueDate: assignment.due_date || null,
      attention: assignment.due_date && assignment.due_date < todayIso() ? "Assignment overdue" : null,
      kind: "assignment",
    });
  });

  const relatedProductIds = new Set<string>();
  assignedJobs.forEach((job) => relatedProductIds.add(job.product_id));
  issuedSlipLines.forEach((line) => relatedProductIds.add(line.product_passport_id));
  if (linkedParty) data.products.filter((product) => product.supplier_id === linkedParty.id || product.designer_id === linkedParty.id).forEach((product) => relatedProductIds.add(product.id));
  supplierPurchaseLines.forEach((line) => (line.product_id || line.mapped_product_passport_id) && relatedProductIds.add(String(line.product_id || line.mapped_product_passport_id)));
  saleLines.filter((line) => personSales.some((sale) => sale.id === line.sale_entry_id)).forEach((line) => relatedProductIds.add(line.product_id));
  personInteractions.forEach((interaction) => relatedProductIds.add(interaction.product_id));
  customerCartItems.filter((item) => activeCustomerCarts.some((cart) => cart.id === item.customer_cart_id)).forEach((item) => relatedProductIds.add(item.product_passport_id));
  data.movements.filter((movement) => movement.authorized_by === linkedUser?.id).forEach((movement) => relatedProductIds.add(movement.product_id));

  const assignedProducts = uniqueProducts(Array.from(relatedProductIds)
    .map((productId) => data.products.find((product) => product.id === productId))
    .filter((product): product is T.Product => Boolean(product))
    .map((product) => ({
      id: product.id,
      name: product.title,
      code: productCode(product),
      stage: productStage(product, versions),
      status: formatHumanLabel(product.status),
      href: `/products/${product.id}?source=profile&tab=${openJobProductIds.has(product.id) ? "production" : kind === "supplier" ? "purchase" : kind === "sales" || kind === "customer" ? "sales" : "inventory"}`,
      relationship: product.supplier_id === linkedParty?.id ? "Supplier linked" : openJobProductIds.has(product.id) ? "Assigned work" : kind === "sales" || kind === "customer" ? "Sales linked" : "Linked product",
    })));

  const documents = data.personDocuments.filter((doc) => doc.person_profile_id === person.id);
  const financialRows = data.accounting.filter((row) => {
    if (linkedParty) return row.credit_account === linkedParty.name || row.debit_account === linkedParty.name || row.related_entity_id === linkedParty.id;
    if (linkedUser) return row.related_entity_id === linkedUser.id || row.credit_account === linkedUser.name || row.debit_account === linkedUser.name;
    return false;
  });
  const documentsAndPayments: ProfileDocumentPaymentItem[] = [
    ...documents.map((doc) => ({
      id: doc.id,
      label: formatHumanLabel(doc.document_type),
      detail: doc.document_number || "Document number not recorded",
      status: doc.verified ? "Verified" : "Needs review",
    })),
    ...financialRows.map((row) => ({
      id: row.id,
      label: formatHumanLabel(row.transaction_type),
      detail: `${formatHumanLabel(row.export_status)} - ${compactDate(row.transaction_date)}`,
      status: formatHumanLabel(row.export_status),
      amount: row.amount,
    })),
    ...purchaseReturns.filter((row) => row.supplier_id === linkedParty?.id).map((row) => ({
      id: row.id,
      label: "Purchase return",
      detail: row.reason,
      status: formatHumanLabel(row.status),
      amount: row.total_amount,
      href: `/purchase?returnId=${row.id}`,
    })),
    ...discountRequests.filter((row) => row.salesperson_id === linkedUser?.id || row.customer_id === linkedParty?.id || row.customer_passport_id === customerPassport?.id).map((row) => ({
      id: row.id,
      label: "Discount request",
      detail: row.reason,
      status: formatHumanLabel(row.status),
      amount: row.original_price - row.requested_price,
      href: `/sales?discountRequestId=${row.id}`,
    })),
    ...salesReturns.filter((row) => row.customer_id === linkedParty?.id || row.customer_passport_id === customerPassport?.id).map((row) => ({
      id: row.id,
      label: "Sales return",
      detail: row.reason,
      status: formatHumanLabel(row.status),
      amount: row.refund_amount,
      href: `/sales?returnId=${row.id}`,
    })),
  ];

  const activityEvents: ProfileHistoryEvent[] = [
    ...(data.activity || [])
      .filter((event) => event.actor_user_id === linkedUser?.id || event.entity_id === linkedParty?.id || event.entity_id === person.id)
      .map((event) => ({ id: event.id, label: formatHumanLabel(event.action), detail: event.summary, createdAt: event.created_at })),
    ...assignedJobs.map((job) => ({ id: `job-${job.id}`, label: `${formatHumanLabel(job.stage)} job`, detail: `${formatHumanLabel(job.status)} - ${productCode(data.products.find((product) => product.id === job.product_id))}`, createdAt: job.created_at, href: `/production?jobIssueId=${job.id}` })),
    ...createdPurchases.map((purchase) => ({ id: `purchase-${purchase.id}`, label: "Purchase invoice", detail: `${purchase.invoice_number || purchase.id} - ${formatHumanLabel(purchase.status)}`, createdAt: purchase.created_at, href: `/purchase?invoiceId=${purchase.id}` })),
    ...personSales.map((sale) => ({ id: `sale-${sale.id}`, label: "Sale", detail: `${sale.invoice_number || sale.id} - ${formatHumanLabel(sale.status)}`, createdAt: sale.created_at, href: `/sales?saleId=${sale.id}` })),
    ...personInteractions.map((interaction) => ({ id: `interaction-${interaction.id}`, label: formatHumanLabel(interaction.interaction_type), detail: productCode(data.products.find((product) => product.id === interaction.product_id)), createdAt: interaction.created_at, href: `/products/${interaction.product_id}?source=profile&tab=sales` })),
  ].sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  const baseContext: Omit<ProfileOperationalContext, "ownerAttention" | "primaryResponsibility" | "searchText"> = {
    person,
    linkedUser,
    linkedParty,
    entity,
    kind,
    roleLabel: formatHumanLabel(person.role_label),
    locationLabel: entity?.name || linkedParty?.location || data.businessGroup.name,
    contactLabel: person.phone || linkedParty?.phone || linkedUser?.phone || "No phone recorded",
    profileCode: linkedParty?.supplier_code || linkedParty?.designer_code || person.supplier_code || person.designer_code || person.id,
    capabilities: data.personCapabilities.filter((capability) => capability.person_profile_id === person.id),
    documents,
    currentWork: sortPersonWorkQueue(workItems),
    assignedProducts,
    documentsAndPayments,
    historyEvents: activityEvents,
  };
  const ownerAttention = getProfileOwnerAttentionItems(baseContext);
  const context: ProfileOperationalContext = {
    ...baseContext,
    ownerAttention,
    primaryResponsibility: "",
    searchText: "",
  };
  context.primaryResponsibility = getProfilePrimaryCurrentResponsibility(context);
  context.searchText = [
    person.name,
    person.phone,
    person.role_label,
    context.roleLabel,
    context.locationLabel,
    context.profileCode,
    linkedParty?.name,
    linkedParty?.phone,
    linkedParty?.supplier_code,
    linkedParty?.designer_code,
    linkedParty?.gstin,
    linkedUser?.email,
    ...context.capabilities.flatMap((cap) => [cap.capability_name, cap.capability_type, cap.notes]),
    ...context.currentWork.flatMap((work) => [work.title, work.detail, work.status, work.productCode, work.recordLabel]),
    ...context.assignedProducts.flatMap((product) => [product.name, product.code, product.stage, product.status]),
    ...supplierPurchaseLines.flatMap((line) => [line.supplier_item_code, line.raw_description, line.mapped_business_product_code]),
  ].filter(Boolean).join(" ").toLowerCase();

  return context;
}

export function getPersonPassport(data: PersonPassportData, personProfileId: string, viewerRole: string, viewerPersonId?: string | null) {
  const context = getProfileOperationalContext({ data, personProfileId, viewerRole, viewerPersonId });
  if (!context) return null;
  return {
    person: context.person,
    linkedUser: context.linkedUser,
    linkedParty: context.linkedParty,
    entity: context.entity,
    isSelf: Boolean(viewerPersonId && viewerPersonId === context.person.id),
    capabilities: context.capabilities,
    documents: context.documents,
    currentWork: context.currentWork,
    performance: [],
    computedMetrics: [],
    payments: { outstanding: context.documentsAndPayments.filter((row) => /not exported|pending/i.test(row.status)).reduce((sum, row) => sum + Number(row.amount || 0), 0), rows: context.documentsAndPayments },
    linkedProducts: context.assignedProducts.map((item) => data.products.find((product) => product.id === item.id)).filter(Boolean) as T.Product[],
    messages: [],
    activity: data.personAssignments.filter((assignment) => assignment.person_profile_id === context.person.id),
    sections: {
      showCurrentWork: true,
      showPerformance: false,
      showPayments: true,
      showLinkedProducts: true,
      showMessages: false,
      showDocuments: context.documents.length > 0,
    },
  };
}

export function getPersonWorkQueue(data: PersonPassportData, personProfileId: string, viewerRole = "owner", viewerPersonId?: string | null) {
  return getProfileOperationalContext({ data, personProfileId, viewerRole, viewerPersonId })?.currentWork || [];
}
