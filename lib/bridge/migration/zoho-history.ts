import type { ZohoApi } from "@/lib/integrations/accounting/providers/zoho-books/session";
import {
  evidenceHash,
  sourceLinks,
  type HistoryKind,
  type HistoryRecord,
} from "./history";
/** Books-native documents only. Zoho Inventory/manufacturing is a different API/product. */
export const zohoHistoryResources = [
  ["contacts", "contact", "contact_id", "ledgers", "master"],
  ["items", "item", "item_id", "items", "master"],
  ["chartofaccounts", "chart_of_account", "account_id", "ledgers", "master"],
  ["invoices", "invoice", "invoice_id", "vouchers", "invoice"],
  ["bills", "bill", "bill_id", "vouchers", "purchase"],
  ["salesorders", "salesorder", "salesorder_id", "vouchers", "sales_order"],
  [
    "purchaseorders",
    "purchaseorder",
    "purchaseorder_id",
    "vouchers",
    "purchase_order",
  ],
  ["customerpayments", "payment", "payment_id", "vouchers", "receipt"],
  ["vendorpayments", "vendorpayment", "payment_id", "vouchers", "payment"],
  ["creditnotes", "creditnote", "creditnote_id", "vouchers", "credit"],
  ["vendorcredits", "vendor_credit", "vendor_credit_id", "vouchers", "credit"],
  ["journals", "journal", "journal_id", "vouchers", "journal"],
] as const;
export function zohoHistoryRecord(
  resource: (typeof zohoHistoryResources)[number],
  payload: Record<string, any>,
): HistoryRecord {
  const [path, object, key, dataset, kind] = resource,
    id = String(payload[key] || "");
  if (!/^\d+$/.test(id)) throw Error(`Zoho ${object} has no exact native ID`);
  const version = String(
    payload.last_modified_time || payload.updated_time || evidenceHash(payload),
  );
  return {
    dataset,
    nativeType: object,
    sourceId: id,
    version,
    name: String(
      payload[`${object}_number`] ||
        payload.payment_number ||
        payload.reference_number ||
        payload.contact_name ||
        payload.item_name ||
        payload.name ||
        payload.account_name ||
        id,
    ),
    kind: kind as HistoryKind,
    date: typeof payload.date === "string" ? payload.date : null,
    created:
      typeof payload.created_time === "string" ? payload.created_time : null,
    identityQuality: "native",
    cancelled: ["void", "cancelled"].includes(payload.status),
    links: sourceLinks(payload),
    unavailable:
      path === "items"
        ? ["reviewed_item_classification", "physical_piece_identity"]
        : [],
    payload,
    payloadHash: evidenceHash(payload),
  };
}
export async function readZohoHistory(api: ZohoApi, organization: string) {
  if (!/^\d+$/.test(organization))
    throw Error("A pinned Zoho organization is required");
  const pass = async () => {
    const orgs = (await api.get("/organizations")).organizations;
    if (!Array.isArray(orgs))
      throw Error("Zoho company identity is unavailable");
    const matches = orgs.filter(
      (o) => String(o.organization_id) === organization,
    );
    if (matches.length !== 1) throw Error("Zoho organization identity changed");
    const records: HistoryRecord[] = [
      {
        dataset: "company",
        nativeType: "organization",
        sourceId: organization,
        version: evidenceHash(matches[0]),
        name: matches[0].name || organization,
        kind: "master",
        date: null,
        created: null,
        identityQuality: "native",
        cancelled: false,
        links: [],
        unavailable: [],
        payload: matches[0],
      },
    ];
    let bytes = 0;
    for (const descriptor of zohoHistoryResources) {
      const [path, object, idKey] = descriptor,
        seen = new Set<string>();
      const rows = await api.list(`/${path}`, path);
      for (const row of rows) {
        const id = String(row[idKey] || "");
        if (!/^\d+$/.test(id) || seen.has(id))
          throw Error(`Zoho ${path} identity is missing or duplicated`);
        seen.add(id);
        const response = await api.get(`/${path}/${id}`);
        let payload = response[object];
        if (Array.isArray(payload))
          payload = payload.length === 1 ? payload[0] : null;
        if (!payload || String(payload[idKey]) !== id)
          throw Error(`Zoho ${path} detail identity changed`);
        bytes += Buffer.byteLength(JSON.stringify(payload));
        if (bytes > 64_000_000 || records.length >= 20000)
          throw Error(
            "Zoho capture exceeds the supported bounded read; no partial snapshot was published",
          );
        records.push(zohoHistoryRecord(descriptor, payload));
      }
    }
    return records.sort((a, b) =>
      JSON.stringify([a.dataset, a.nativeType, a.sourceId]).localeCompare(
        JSON.stringify([b.dataset, b.nativeType, b.sourceId]),
      ),
    );
  };
  const records = await pass(),
    second = await pass();
  if (evidenceHash(records) !== evidenceHash(second))
    throw Error(
      "Zoho changed during the two-pass source read; rescan before approval",
    );
  const counts = records.reduce<Record<string, number>>((a, r) => {
    a[r.dataset] = (a[r.dataset] || 0) + 1;
    return a;
  }, {});
  return {
    records,
    manifest: {
      counts,
      adapter: "zoho-books-v3-details-v1",
      organization,
      unavailable: [
        "native_job_work_api",
        "manufacturing_lineage",
        "verified_physical_stock_by_custody",
        "tally_only_groups_batches_units",
      ],
      coverage:
        "Exact Books details and recorded references; no assertion of Zoho Inventory, custom job-work, or physical stock coverage",
    },
  };
}
