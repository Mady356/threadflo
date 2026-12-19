/** Data carried over Bridge IPC. OAuth secrets and provider response bodies stay on the server. */
export type ZohoReviewSession = {
  grant: string;
  connectionId: string;
  organizationId: string;
  organizations: Array<{ id: string; name: string; currency: string | null }>;
  organization: string;
  region: string;
  currency: string | null;
  entity: string;
  confirmed: boolean;
  enabled: boolean;
  reviewed: boolean;
  reviewedAt?: string;
  revision: string;
};
export type DiscoveryRecord = {
  id: string;
  name: string;
  code?: string;
  gst?: string;
  type?: string;
  detail?: string;
  rate?: number;
  members?: string[];
  remoteId?: string;
};
export const discoveryResources = [
  "accounts",
  "taxes",
  "taxgroups",
  "customers",
  "suppliers",
  "items",
  "local_customer",
  "local_supplier",
  "local_item",
  "links",
  "mappings",
] as const;
export type DiscoveryResource = (typeof discoveryResources)[number];
export type DiscoveryData = Record<DiscoveryResource, DiscoveryRecord[]>;
export type ReviewGroup =
  | "Accounts and payments"
  | "GST taxes and groups"
  | "Customers and suppliers"
  | "Items";
export type Decision = {
  id: string;
  name: string;
  group: ReviewGroup;
  kind: "account" | "tax" | "supplier" | "customer" | "item";
  key: string;
  candidates: DiscoveryRecord[];
  remoteId?: string;
  saved?: string;
};
export type ActivityRow = {
  id: string;
  kind: string;
  reference: string;
  created: string;
  status: string;
  error: string | null;
  needsMappingReview?: boolean;
};
export const groups: ReviewGroup[] = [
  "Accounts and payments",
  "GST taxes and groups",
  "Customers and suppliers",
  "Items",
];
const norm = (s?: string) => (s ?? "").trim().toLowerCase();
export function discoverMappings(data: DiscoveryData): Decision[] {
  const result: Decision[] = [];
  function mapping(
    kind: "tax" | "account",
    key: string,
    name: string,
    candidates: DiscoveryRecord[],
  ) {
    const saved = data.mappings.find(
      (m) => m.type === kind && m.id === key,
    )?.remoteId;
    result.push({
      id: kind + ":" + key,
      key,
      kind,
      name,
      group: kind === "tax" ? groups[1] : groups[0],
      candidates,
      saved,
      remoteId: saved
        ? candidates.find((c) => c.id === saved)?.id
        : candidates.length === 1
          ? candidates[0].id
          : undefined,
    });
  }
  for (const [key, label, types] of [
    ["sales", "Sales account", ["income", "other_income"]],
    [
      "purchases",
      "Purchase account",
      ["expense", "cost_of_goods_sold", "other_expense"],
    ],
    ["payment:Cash", "Cash account", ["cash", "bank", "credit_card"]],
  ] as const)
    mapping(
      "account",
      key,
      label,
      data.accounts.filter((a) =>
        (types as readonly string[]).includes(a.type || ""),
      ),
    );
  for (const m of data.mappings.filter(
    (m) =>
      m.type === "account" &&
      m.id.startsWith("payment:") &&
      m.id !== "payment:Cash",
  ))
    mapping(
      "account",
      m.id,
      m.id.slice(8),
      data.accounts.filter((a) =>
        ["cash", "bank", "credit_card"].includes(a.type || ""),
      ),
    );
  const taxes = new Map<string, DiscoveryRecord[]>();
  function tax(rate: number | undefined, side: string, row: DiscoveryRecord) {
    if (rate === undefined || !Number.isFinite(rate) || rate < 0) return;
    const key = "gst_" + rate + "_" + side;
    taxes.set(key, [...(taxes.get(key) || []), row]);
  }
  for (const row of data.taxes)
    if (row.type === "igst") tax(row.rate, "inter", row);
  for (const group of data.taxgroups) {
    const members = group.members?.map((id) =>
      data.taxes.find((t) => t.id === id),
    );
    if (
      members?.length === 2 &&
      members[0] &&
      members[1] &&
      members[0].rate !== undefined &&
      members[0].rate === members[1].rate &&
      members
        .map((t) => t?.type)
        .sort()
        .join(",") === "cgst,sgst"
    )
      tax(members[0].rate * 2, "intra", group);
  }
  for (const m of data.mappings.filter(
    (m) => m.type === "tax" && !taxes.has(m.id),
  ))
    taxes.set(m.id, []);
  for (const [key, candidates] of taxes)
    mapping(
      "tax",
      key,
      key.replace(/^gst_/, "GST ").replace(/_(intra|inter)$/, "% $1-state"),
      candidates,
    );
  for (const kind of ["supplier", "customer", "item"] as const) {
    const local = data[("local_" + kind) as DiscoveryResource],
      remote =
        kind === "supplier"
          ? data.suppliers
          : kind === "customer"
            ? data.customers
            : data.items;
    const links = data.links.filter((l) => l.type === kind),
      byId = new Map(remote.map((r) => [r.id, r]));
    const localIdentity = (l: DiscoveryRecord) =>
      norm(kind === "item" ? l.code : l.gst);
    const remoteIdentity = (r: DiscoveryRecord) =>
      norm(kind === "item" ? r.code : r.gst);
    const localCounts = new Map<string, number>(),
      linksByLocal = new Map(links.map((l) => [l.id, l.remoteId]));
    const linkedRemote = new Set(links.map((l) => l.remoteId));
    const unlinked = remote.filter((r) => !linkedRemote.has(r.id));
    const codeIndex = new Map<string, DiscoveryRecord[]>(),
      nameIndex = new Map<string, DiscoveryRecord[]>();
    for (const r of unlinked) {
      for (const [index, value] of [
        [codeIndex, remoteIdentity(r)],
        [nameIndex, norm(r.name)],
      ] as const) {
        if (!value) continue;
        const list = index.get(value);
        if (list) list.push(r);
        else index.set(value, [r]);
      }
    }
    for (const row of local) {
      const key = localIdentity(row) || norm(row.name);
      localCounts.set(key, (localCounts.get(key) || 0) + 1);
    }
    for (const row of local) {
      const saved = linksByLocal.get(row.id);
      const key = localIdentity(row);
      const matches =
        (key ? codeIndex.get(key) : nameIndex.get(norm(row.name))) || [];
      const available = kind !== "item" && row.gst ? matches : unlinked;
      const suggested =
        matches.length === 1 && localCounts.get(key || norm(row.name)) === 1
          ? matches[0].id
          : undefined;
      result.push({
        id: kind + ":" + row.id,
        key: row.id,
        name: [row.code, row.name].filter(Boolean).join(" · "),
        kind,
        group: kind === "item" ? groups[3] : groups[2],
        candidates: saved
          ? byId.has(saved)
            ? [byId.get(saved)!]
            : []
          : available,
        saved,
        remoteId: saved ? (byId.has(saved) ? saved : undefined) : suggested,
      });
    }
  }
  // Two different keys can still suggest the same master (e.g. SKU vs name).
  const claimed = new Map<string, number>();
  for (const d of result.filter(
    (d) => ["item", "customer", "supplier"].includes(d.kind) && d.remoteId,
  )) {
    const key = d.kind + ":" + d.remoteId;
    claimed.set(key, (claimed.get(key) || 0) + 1);
  }
  for (const d of result)
    if (!d.saved && (claimed.get(d.kind + ":" + d.remoteId) || 0) > 1)
      d.remoteId = undefined;
  return result;
}
