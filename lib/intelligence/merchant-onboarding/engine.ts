/**
 * New-merchant onboarding agent (INT-AGT-008, build-for-review only).
 *
 * Turns an existing business's source files into a reviewed import proposal. Read and propose only: it never writes
 * records, creates accounts, connects a system, merges identities or confirms opening stock. Same input, same output.
 *
 * Handover rules: BRG-001 (each source row is its own identity until a person links it), BRG-004 (unfinished customer
 * and karigar work is listed explicitly), BRG-005 (advances stay on the original order; no new payment is proposed),
 * BRG-006 (a re-run proposes from the source again and never replays history), BRG-007 (source quantities are kept
 * apart from the verified opening state, which needs a physical count or a reviewed method), INT-CORE-002 (a similar
 * name never establishes identity).
 */
import { createHash } from "node:crypto";
import { ledgerRole, nativeNumber } from "@/lib/bridge/shop-reconciliation";
import {
  generateBusinessProductCode,
  getSupplierMasterCode,
} from "@/lib/business-product-codes";
import { normalizeGstin, normalizeInvoiceDate } from "@/lib/invoice-utils";
import { csvRow } from "@/lib/intelligence/csv";
import { gstinState } from "@/lib/tax/gst";
import {
  businessNamingParts,
  identityKey,
  validNamingRule,
} from "@/lib/threadflo/item-naming";
import { mapColumns } from "./columns";
import { similarityKey, splitName, tokenise, readColour } from "./names";
import type * as M from "./types";

export const AGENT_ID = "intelligence.merchant-onboarding" as const;
const MAX_ROWS = 5000;
const STALE_DAYS = 30;

const hash = (value: unknown) =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex").slice(0, 24);

const PHONE = /(?<![\dA-Za-z])(?:\+?91[\s-]?|0)?[6-9]\d{4}[\s-]?\d{5}(?!\d)/g;
const EMAIL = /[^\s@"]+@[^\s@"]+\.[a-z]{2,}/gi;
/** Source text as data: control characters removed, length capped, phone numbers and emails redacted. */
export function clean(value: unknown): string {
  return String(value ?? "")
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(PHONE, "[redacted]")
    .replace(EMAIL, "[redacted]")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 200);
}
/** A cell a spreadsheet would evaluate: "=", "@", or a sign before something that is not a number ("-1 pcs" is data). */
const isFormulaLike = (s: string) => /^\s*(?:[=@]|[+-]\s*[^\d\s.])/.test(s);

export function parseInr(text: string | null): number | null {
  if (!text) return null;
  const v = text
    .trim()
    .replace(/^(₹|INR|Rs\.?)\s*/i, "")
    .replace(/\s+/g, "");
  if (
    !/^(?:\d+|\d{1,3}(?:,\d{3})+|\d{1,2}(?:,\d{2})+,\d{3})(?:\.\d{1,2})?$/.test(
      v,
    )
  )
    return null;
  return Number(v.replaceAll(",", ""));
}
const isoDate = (text: string | null) => {
  if (!text) return null;
  const d = normalizeInvoiceDate(text);
  return d && /^\d{4}-\d{2}-\d{2}$/.test(d) && Number.isFinite(Date.parse(d))
    ? d
    : null;
};

const GSTIN_CHARS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ";
export function gstinChecksumOk(gstin: string) {
  let sum = 0;
  for (let i = 0; i < 14; i++) {
    const p = GSTIN_CHARS.indexOf(gstin[i]) * (i % 2 ? 2 : 1);
    sum += Math.floor(p / 36) + (p % 36);
  }
  return GSTIN_CHARS[(36 - (sum % 36)) % 36] === gstin[14];
}

type Row = {
  file: M.SourceFile;
  row: number;
  get: (field: string) => string | null;
  formula: boolean;
  ref: (field?: string) => M.CellRef;
};
type Read = { mapping: M.FileMapping; rows: Row[] };

function readFile(file: M.SourceFile, asOf: string, caveats: string[]): Read {
  const freshness: M.FileMapping["freshness"] = !file.exportedAt
    ? "unknown"
    : Date.parse(asOf) - Date.parse(file.exportedAt) > STALE_DAYS * 86_400_000
      ? "stale"
      : "fresh";
  const name = clean(file.fileName);
  if (freshness === "unknown")
    caveats.push(
      `${name}: export date unknown, so its freshness cannot be judged.`,
    );
  if (freshness === "stale")
    caveats.push(
      `${name}: exported more than ${STALE_DAYS} days before this snapshot; re-export before relying on it.`,
    );
  if (file.access === "denied") {
    caveats.push(
      `${name}: not readable with the current permissions; nothing from it is used and its contents are unknown, not empty.`,
    );
    return {
      mapping: {
        fileId: file.fileId,
        fileName: name,
        kind: file.kind,
        status: "not_read",
        fields: [],
        ignoredColumns: [],
        rowsRead: 0,
        freshness,
      },
      rows: [],
    };
  }
  if (file.access === "partial")
    caveats.push(
      `${name}: only part of this file was readable; counts from it are lower bounds.`,
    );
  const { fields, ignored } = mapColumns(file.kind, file.headers);
  const all = file.rows.slice(0, MAX_ROWS);
  if (file.rows.length > MAX_ROWS)
    caveats.push(`${name}: only the first ${MAX_ROWS} rows were read.`);
  const nonEmpty = (i: number) =>
    all.filter((r) => String(r.cells[i] ?? "").trim() !== "").length;
  const missing = fields.filter((f) => f.required && f.status !== "mapped");
  const mapping: M.FileMapping = {
    fileId: file.fileId,
    fileName: name,
    kind: file.kind,
    status: missing.length ? "blocked_missing_required" : "ready_for_review",
    fields: fields.map((f) => ({
      ...f,
      column: f.column && { ...f.column, header: clean(f.column.header) },
      candidates: f.candidates.map((c) => ({ ...c, header: clean(c.header) })),
    })),
    ignoredColumns: ignored.map((c) => ({
      ...c,
      header: clean(c.header),
      nonEmpty: nonEmpty(c.index),
    })),
    rowsRead: missing.length ? 0 : all.length,
    freshness,
  };
  for (const f of missing)
    caveats.push(
      `${name}: required field "${f.field}" is ${f.status === "ambiguous" ? "ambiguous between columns" : "not found"}; rows are not read until a person maps it.`,
    );
  const personal = ignored.filter((c) => c.reason === "personal").length;
  if (personal)
    caveats.push(
      `${name}: ${personal} personal contact column(s) were not read.`,
    );
  if (missing.length) return { mapping, rows: [] };
  const col = new Map(
    fields.flatMap((f) =>
      f.status === "mapped" && f.column ? [[f.field, f.column] as const] : [],
    ),
  );
  const rows = all.map((r): Row => {
    const raw = (field: string) => {
      const c = col.get(field);
      const v = c ? r.cells[c.index] : null;
      const s = v === null || v === undefined ? "" : String(v).trim();
      return s || null;
    };
    const formula = [...col.keys()].some((f) => isFormulaLike(raw(f) || ""));
    return {
      file,
      row: r.row,
      formula,
      get: (field) => {
        const v = raw(field);
        return v === null ? null : clean(v) || null;
      },
      ref: (field) => ({
        fileId: file.fileId,
        fileName: name,
        row: r.row,
        column: field ? (col.get(field)?.header ?? null) : null,
      }),
    };
  });
  return { mapping, rows };
}

function proposeCode(
  snapshot: M.OnboardingSnapshot,
  split: M.NameSplit,
  supplier: string | null,
  taken: string[],
): M.CodeProposal {
  const rule = snapshot.namingRule;
  if (!rule || !validNamingRule(rule))
    return {
      code: null,
      status: "incomplete",
      messages: [
        "No valid business naming rule in the snapshot; codes are not proposed.",
      ],
    };
  const held = rule.fields.filter(
    (f) =>
      ({
        product: split.product,
        colour: split.colour,
        size: split.size,
        design: split.design,
      })[f as "product"]?.status === "ambiguous",
  );
  if (held.length)
    return {
      code: null,
      status: "held_ambiguous",
      messages: [`Resolve ${held.join(", ")} before a code is proposed.`],
    };
  const who = supplier
    ? getSupplierMasterCode({ name: supplier, party_type: "supplier" })
    : "";
  const parts = businessNamingParts(rule, {
    who,
    product: split.product.value,
    design: split.design.value,
    colour: split.colour.value,
    size: split.size.value,
  });
  const r = generateBusinessProductCode({
    namingRule: rule,
    namingParts: parts,
    existingProductCodes: taken,
  });
  return {
    code: r.code,
    status:
      r.status === "generated"
        ? "proposed"
        : r.duplicate
          ? "duplicate"
          : "incomplete",
    messages: r.errors,
  };
}

const codeKey = (code: string | null) =>
  code ? code.toUpperCase().replace(/[^A-Z0-9]+/g, "") : "";

function buildCase(
  kind: M.ReviewCase["kind"],
  summary: string,
  items: { id: string; ref: M.CellRef }[],
  differences: M.ReviewCase["differences"],
): M.ReviewCase {
  const ids = items.map((i) => i.id).sort();
  return {
    id: `case-${hash([kind, ids])}`,
    revision: hash([summary, differences, items.map((i) => i.ref)]),
    kind,
    summary,
    evidence: items.map((i) => i.ref),
    differences,
    merge: "never_automatic",
    review: "human_review_required",
  };
}

function itemCases(items: M.ProposedItem[]): M.ReviewCase[] {
  const cases: M.ReviewCase[] = [];
  const paired = new Set<string>();
  const group = <K>(
    list: M.ProposedItem[],
    key: (i: M.ProposedItem) => K | null,
  ) => {
    const m = new Map<K, M.ProposedItem[]>();
    for (const i of list) {
      const k = key(i);
      if (k === null || k === "") continue;
      m.set(k, [...(m.get(k) || []), i]);
    }
    return [...m.values()].filter((g) => g.length > 1);
  };
  const diffs = (g: M.ProposedItem[]) =>
    (["sourcePrice", "sourceQuantity", "unit", "hsn"] as const).flatMap(
      (field) => {
        const known = g.map((i) => i[field]).filter((v) => v !== null);
        return new Set(known.map((v) => String(v).toLowerCase())).size > 1
          ? [{ field, values: g.map((i) => i[field]) }]
          : [];
      },
    );
  for (const g of group(items, (i) =>
    i.sourceCode ? `${i.source.fileId}:${codeKey(i.sourceCode)}` : null,
  ))
    cases.push(
      buildCase(
        "duplicate_code_in_file",
        `Code ${g[0].sourceCode} appears ${g.length} times in ${g[0].source.fileName}.`,
        g.map((i) => ({ id: i.id, ref: i.source })),
        diffs(g),
      ),
    );
  const crossFile = (g: M.ProposedItem[]) =>
    new Set(g.map((i) => i.source.fileId)).size > 1;
  for (const g of group(items, (i) => codeKey(i.sourceCode) || null).filter(
    crossFile,
  )) {
    const d = diffs(g);
    g.forEach((i) => paired.add(i.id));
    cases.push(
      buildCase(
        d.length ? "cross_source_conflict" : "cross_source_same_code",
        d.length
          ? `Code ${g[0].sourceCode} differs between sources in ${d.map((x) => x.field).join(", ")}. Review; never merged automatically.`
          : `Code ${g[0].sourceCode} appears in more than one source. A person decides whether they are the same piece.`,
        g.map((i) => ({ id: i.id, ref: i.source })),
        d,
      ),
    );
  }
  for (const g of group(
    items.filter((i) => !paired.has(i.id)),
    (i) => identityKey(i.name),
  ).filter(crossFile)) {
    g.forEach((i) => paired.add(i.id));
    cases.push(
      buildCase(
        "same_name_needs_review",
        `"${g[0].name}" appears in more than one source without a shared code.`,
        g.map((i) => ({ id: i.id, ref: i.source })),
        diffs(g),
      ),
    );
  }
  for (const g of group(
    items.filter((i) => !paired.has(i.id) && i.split.status === "clean"),
    (i) => similarityKey(i.split),
  )) {
    if (new Set(g.map((i) => identityKey(i.name))).size < 2) continue;
    cases.push(
      buildCase(
        "similar_name_not_identity",
        `Names read alike (${g.map((i) => `"${i.name}"`).join(", ")}). Similar names do not establish identity.`,
        g.map((i) => ({ id: i.id, ref: i.source })),
        diffs(g),
      ),
    );
  }
  return cases;
}

const CLOSED_ORDER = new Set([
  "delivered",
  "closed",
  "completed",
  "complete",
  "cancelled",
  "canceled",
  "done",
]);
const CLOSED_JOB = new Set([
  "received",
  "completed",
  "complete",
  "closed",
  "done",
  "cancelled",
  "canceled",
]);

function inherited(
  read: Read[],
  kind: "open_orders" | "karigar_jobs",
  items: M.ProposedItem[],
  asOf: string,
  excluded: { n: number },
) {
  const files = read.filter((r) => r.mapping.kind === kind);
  if (
    !files.length ||
    files.every((f) => f.mapping.status !== "ready_for_review")
  )
    return null;
  const byName = new Map<string, M.ProposedItem[]>();
  for (const i of items)
    for (const k of new Set([identityKey(i.name), identityKey(i.sourceCode)]))
      if (k) byName.set(k, [...(byName.get(k) || []), i]);
  const today = asOf.slice(0, 10);
  return files.flatMap(({ rows }) =>
    rows.flatMap((r): M.InheritedWork[] => {
      const ref = r.get("ref");
      const status = r.get("status");
      const closed = kind === "open_orders" ? CLOSED_ORDER : CLOSED_JOB;
      if (!ref) return [];
      if (status && closed.has(status.toLowerCase())) {
        excluded.n += 1;
        return [];
      }
      const flags: string[] = [];
      const qtyText = r.get("quantity");
      const quantity = nativeNumber(qtyText);
      const cameBackText = kind === "karigar_jobs" ? r.get("cameBack") : null;
      const cameBack = nativeNumber(cameBackText);
      const due = isoDate(r.get("due"));
      const date = isoDate(r.get("date"));
      const advanceText = kind === "open_orders" ? r.get("advance") : null;
      const advanceInr = parseInr(advanceText);
      if (quantity === null) flags.push("quantity_unknown");
      if (kind === "karigar_jobs" && cameBack === null)
        flags.push("came_back_unknown");
      if (quantity !== null && cameBack !== null && cameBack > quantity)
        flags.push("came_back_exceeds_given");
      if (due && due < today) flags.push("overdue_in_source");
      if (r.get("due") && !due) flags.push("due_date_unreadable");
      if (advanceText && advanceInr === null) flags.push("advance_unreadable");
      if (advanceInr !== null) flags.push("advance_stays_on_original_order");
      if (!r.get("party")) flags.push("party_unknown");
      if (!status) flags.push("status_unknown");
      if (r.formula) flags.push("formula_like_cell");
      const item = r.get("item");
      const matches = item ? byName.get(identityKey(item)) || [] : [];
      if (!matches.length) flags.push("item_not_matched_exactly");
      return [
        {
          id: `${kind === "open_orders" ? "order" : "job"}-${hash([r.file.fileId, r.row])}`,
          kind: kind === "open_orders" ? "customer_order" : "karigar_job",
          ref,
          source: r.ref("ref"),
          party: r.get("party"),
          item,
          itemCandidates: matches.map((m) => m.id),
          quantity,
          cameBack,
          // Source-stated only. Job Receive in Threadflo records what came back (DEC-019); this never confirms one.
          sourceOutstanding:
            quantity !== null && cameBack !== null && cameBack <= quantity
              ? quantity - cameBack
              : kind === "open_orders"
                ? quantity
                : null,
          advanceInr,
          date,
          due,
          stage: r.get("stage"),
          sourceStatus: status,
          state: "inherited_for_review",
          flags,
        },
      ];
    }),
  );
}

function partyRole(
  group: string | null,
  groups: Record<string, string>,
): M.ProposedParty["role"] {
  if (!group) return "unknown";
  const g = group.toLowerCase();
  if (/\b(customers?|debtors?|buyers?)\b/.test(g)) return "customer";
  if (/\b(suppliers?|creditors?|vendors?)\b/.test(g)) return "supplier";
  const role = ledgerRole(group, new Map(Object.entries(groups)));
  return role === "customer" || role === "supplier"
    ? role
    : role === "account"
      ? "unknown"
      : "other_account";
}

function parties(
  read: Read[],
  groups: Record<string, string>,
  cases: M.ReviewCase[],
): M.ProposedParty[] | null {
  const files = read.filter(
    (r) =>
      r.mapping.kind === "ledger_list" &&
      r.mapping.status === "ready_for_review",
  );
  if (!files.length) return null;
  const out = files.flatMap(({ rows }) =>
    rows.flatMap((r): M.ProposedParty[] => {
      const name = r.get("name");
      if (!name) return [];
      const gstin = normalizeGstin(r.get("gstin"));
      const state = r.get("state");
      const stateCode = gstin ? gstinState(gstin) : "";
      const gstinCheck: M.ProposedParty["gstinCheck"] = !gstin
        ? "missing"
        : !stateCode
          ? "invalid_format"
          : !gstinChecksumOk(gstin)
            ? "checksum_mismatch"
            : state && /^\d{2}$/.test(state) && state !== stateCode
              ? "state_mismatch"
              : "valid";
      const flags = r.formula ? ["formula_like_cell"] : [];
      return [
        {
          id: `party-${hash([r.file.fileId, r.row])}`,
          source: r.ref("name"),
          name,
          role: partyRole(r.get("group"), groups),
          group: r.get("group"),
          gstin,
          gstinCheck,
          gstState: stateCode || null,
          flags,
        },
      ];
    }),
  );
  const groupBy = (key: (p: M.ProposedParty) => string | null) => {
    const m = new Map<string, M.ProposedParty[]>();
    for (const p of out) {
      const k = key(p);
      if (k) m.set(k, [...(m.get(k) || []), p]);
    }
    return [...m.values()].filter((g) => g.length > 1);
  };
  const ev = (g: M.ProposedParty[]) =>
    g.map((p) => ({ id: p.id, ref: p.source }));
  const valid = (p: M.ProposedParty) =>
    p.gstinCheck !== "missing" && p.gstinCheck !== "invalid_format";
  for (const g of groupBy((p) => (p.gstin && valid(p) ? p.gstin : null))) {
    const roles = new Set(g.map((p) => p.role));
    cases.push(
      buildCase(
        "duplicate_party_gstin",
        `GSTIN ${g[0].gstin} is on ${g.length} parties${roles.size > 1 ? " with different roles" : ""}. Review; never merged automatically.`,
        ev(g),
        [{ field: "name", values: g.map((p) => p.name) }],
      ),
    );
  }
  for (const g of groupBy((p) =>
    p.gstin && valid(p) ? p.gstin.slice(2, 12) : null,
  ))
    if (new Set(g.map((p) => p.gstin)).size > 1)
      cases.push(
        buildCase(
          "same_pan_other_registration",
          "Parties share a PAN with different GST registrations; they may be branches of one business.",
          ev(g),
          [{ field: "gstin", values: g.map((p) => p.gstin) }],
        ),
      );
  for (const g of groupBy((p) => (p.gstin ? null : identityKey(p.name))))
    cases.push(
      buildCase(
        "same_party_name_no_gstin",
        `"${g[0].name}" appears ${g.length} times without a GSTIN. A shared name does not establish identity.`,
        ev(g),
        [],
      ),
    );
  return out;
}

const PHOTO_EXT = /\.(jpe?g|png|webp|heic)$/i;
function photos(
  names: string[] | null | undefined,
  items: M.ProposedItem[],
): M.PhotoCandidate[] | null {
  if (names === null || names === undefined) return null;
  return [...names].sort().map((raw): M.PhotoCandidate => {
    const fileName = clean(raw);
    if (!PHOTO_EXT.test(raw))
      return {
        fileName,
        status: "ignored",
        candidates: [],
        link: "candidate_only",
      };
    const stem = tokenise(raw.replace(PHOTO_EXT, "")).map((t) =>
      t.toLowerCase(),
    );
    const joined = `-${stem.join("-")}-`;
    const found = new Map<string, M.PhotoCandidate["candidates"][number]>();
    for (const i of items) {
      const code = i.sourceCode
        ? tokenise(i.sourceCode).map((t) => t.toLowerCase())
        : [];
      if (code.length && joined.includes(`-${code.join("-")}-`)) {
        found.set(i.id, {
          itemId: i.id,
          name: i.name,
          basis: "source code in filename",
        });
        continue;
      }
      const d = i.split.design.value?.toLowerCase();
      const c = i.split.colour.value;
      if (
        d &&
        c &&
        stem.includes(d) &&
        stem.some((t) => readColour(t).length === 1 && readColour(t)[0] === c)
      )
        found.set(i.id, {
          itemId: i.id,
          name: i.name,
          basis: "design number and colour in filename",
        });
    }
    const candidates = [...found.values()];
    return {
      fileName,
      status:
        candidates.length === 0
          ? "unmatched"
          : candidates.length === 1
            ? "candidate"
            : "ambiguous",
      candidates,
      link: "candidate_only",
    };
  });
}

function checklist(
  s: M.SetupFacts | null | undefined,
  mappings: M.FileMapping[],
  openCases: number,
  work: number | null,
): M.ImportProposal["checklist"] {
  const step = (
    key: M.ChecklistStep["key"],
    label: string,
    state: M.ChecklistStep["state"],
    detail: string,
  ): M.ChecklistStep => ({ key, label, state, detail });
  const blocked = mappings.filter(
    (m) => m.status !== "ready_for_review",
  ).length;
  const b = s?.branches,
    st = s?.staff,
    a = s?.accounting,
    sh = s?.shopify,
    sc = s?.stockCount;
  const steps = [
    step(
      "source_files_mapped",
      "Map source file columns",
      !mappings.length ? "unknown" : blocked ? "blocked" : "pending",
      !mappings.length
        ? "No source files supplied."
        : blocked
          ? `${blocked} file(s) need a column decision or access.`
          : "Every file has a proposed mapping awaiting approval.",
    ),
    step(
      "branches",
      "Register branches",
      !b
        ? "unknown"
        : b.length && b.every((x) => x.registrationReviewed)
          ? "done"
          : "pending",
      !b
        ? "Branch setup not known."
        : !b.length
          ? "No branch registered yet."
          : `${b.filter((x) => x.registrationReviewed).length} of ${b.length} branch registration(s) reviewed.`,
    ),
    step(
      "staff",
      "Invite staff",
      !st
        ? "unknown"
        : st.accepted > 0 && st.accepted >= st.invited
          ? "done"
          : "pending",
      !st
        ? "Staff setup not known."
        : `${st.accepted} of ${st.invited} invitation(s) accepted.`,
    ),
    step(
      "accounting_connection",
      "Connect accounting",
      !a
        ? "unknown"
        : a.kind === "none"
          ? "pending"
          : a.kind === "tally_bridge"
            ? a.paired && a.companyPinned
              ? "done"
              : "pending"
            : a.connected
              ? "done"
              : "pending",
      !a
        ? "Accounting setup not known."
        : a.kind === "none"
          ? "No accounting connection yet. The agent never connects one."
          : a.kind === "tally_bridge"
            ? `Bridge ${a.paired ? "paired" : "not paired"}; Tally company ${a.companyPinned ? "pinned" : "not pinned"}.`
            : `Zoho ${a.connected ? "connected" : "not connected"}.`,
    ),
    step(
      "shopify_mapping",
      "Map Shopify variants",
      !sh
        ? "unknown"
        : !sh.connected
          ? "pending"
          : sh.sellableVariants > 0 && sh.mappedVariants >= sh.sellableVariants
            ? "done"
            : "pending",
      !sh
        ? "Shopify setup not known."
        : !sh.connected
          ? "Shopify not connected (optional per merchant)."
          : `${sh.mappedVariants} of ${sh.sellableVariants} sellable variant(s) linked to a verified Threadflo variant.`,
    ),
    step(
      "conflicts_reviewed",
      "Review duplicates and conflicts",
      openCases ? "pending" : mappings.length ? "done" : "unknown",
      `${openCases} case(s) await review.`,
    ),
    step(
      "inherited_work_reviewed",
      "Review inherited orders and karigar jobs",
      work === null ? "unknown" : work ? "pending" : "done",
      work === null
        ? "No readable open-order or karigar-job file; unfinished work is unknown, not zero."
        : `${work} open item(s) to review.`,
    ),
    step(
      "first_stock_count",
      "Complete the first stock count",
      !sc ? "unknown" : sc.completed ? "done" : "pending",
      !sc
        ? "Stock count status not known. Opening stock stays unverified."
        : sc.completed
          ? `Counted${sc.countedOn ? ` on ${clean(sc.countedOn)}` : ""}. Count lines are reconciled outside this agent.`
          : "Not counted. Opening stock stays unverified.",
    ),
  ];
  return {
    steps,
    done: steps.filter((x) => x.state === "done").length,
    total: steps.length,
  };
}

/** Last guard: every string leaving the agent is redacted again, so no phone number or email can escape. */
function redactDeep<T>(v: T): T {
  if (typeof v === "string")
    return v.replace(PHONE, "[redacted]").replace(EMAIL, "[redacted]") as T;
  if (Array.isArray(v)) return v.map(redactDeep) as T;
  if (v && typeof v === "object")
    return Object.fromEntries(
      Object.entries(v).map(([k, x]) => [k, redactDeep(x)]),
    ) as T;
  return v;
}

export function buildImportProposal(
  snapshot: M.OnboardingSnapshot,
): M.ImportProposal {
  const caveats: string[] = [];
  const files = [...(snapshot.files || [])].sort((a, b) =>
    a.fileId.localeCompare(b.fileId),
  );
  const read = files.map((f) => readFile(f, snapshot.asOf, caveats));
  const taken = [...(snapshot.existingProductCodes || [])];
  const items: M.ProposedItem[] = read
    .filter(
      (r) =>
        r.mapping.kind === "item_list" ||
        r.mapping.kind === "tally_stock_items",
    )
    .flatMap(({ mapping, rows }) =>
      rows.flatMap((r): M.ProposedItem[] => {
        const name = r.get("name");
        if (!name) return [];
        const flags: string[] = r.formula ? ["formula_like_cell"] : [];
        const qtyText = r.get("quantity");
        const sourceQuantity = nativeNumber(qtyText);
        if (qtyText && sourceQuantity === null)
          flags.push("quantity_unreadable");
        if (sourceQuantity !== null && sourceQuantity < 0)
          flags.push("negative_quantity_in_source");
        const priceText = r.get("price");
        const sourcePrice = parseInr(priceText);
        if (priceText && sourcePrice === null) flags.push("price_unreadable");
        const split = splitName(name, {
          colour: r.get("colour"),
          size: r.get("size"),
        });
        const design = r.get("design");
        if (design && split.design.status === "missing")
          split.design = {
            value: design.toUpperCase(),
            status: "found",
            candidates: [design.toUpperCase()],
            from: "column",
          };
        const code = proposeCode(snapshot, split, r.get("supplier"), taken);
        if (code.code && code.status === "proposed") taken.push(code.code);
        return [
          {
            id: `item-${hash([r.file.fileId, r.row])}`,
            source: r.ref("name"),
            sourceKind: mapping.kind,
            name,
            sourceCode: r.get("code"),
            split,
            category: r.get("category"),
            unit: r.get("unit"),
            hsn: r.get("hsn"),
            sourcePrice,
            sourceQuantity,
            codeProposal: code,
            flags,
          },
        ];
      }),
    );
  const reviewCases = itemCases(items);
  const conflicted = new Set(
    reviewCases
      .filter((c) => c.differences.some((d) => d.field === "sourceQuantity"))
      .flatMap((c) => c.evidence.map((e) => `${e.fileId}:${e.row}`)),
  );
  const stale = new Set(
    read
      .filter((r) => r.mapping.freshness !== "fresh")
      .map((r) => r.mapping.fileId),
  );
  const counted = snapshot.setup?.stockCount?.completed === true;
  const openingLines: M.OpeningStockLine[] = items.map((i) => ({
    itemId: i.id,
    name: i.name,
    source: i.source,
    sourceKind: i.sourceKind,
    sourceQuantity: i.sourceQuantity,
    unit: i.unit,
    openingState: "unverified_opening",
    verifiedQuantity: null,
    needs: counted ? "physical_count_or_reviewed_method" : "physical_count",
    flags: [
      ...(i.sourceQuantity === null ? ["quantity_unknown"] : []),
      ...(conflicted.has(`${i.source.fileId}:${i.source.row}`)
        ? ["sources_disagree"]
        : []),
      ...(stale.has(i.source.fileId) ? ["source_not_fresh"] : []),
      ...i.flags.filter((f) => f === "negative_quantity_in_source"),
    ],
  }));
  const excluded = { n: 0 };
  const customerOrders = inherited(
    read,
    "open_orders",
    items,
    snapshot.asOf,
    excluded,
  );
  const karigarJobs = inherited(
    read,
    "karigar_jobs",
    items,
    snapshot.asOf,
    excluded,
  );
  if (!customerOrders)
    caveats.push(
      "No readable open-order file: inherited customer orders are unknown, not zero.",
    );
  if (!karigarJobs)
    caveats.push(
      "No readable karigar-job file: work with karigars is unknown, not zero.",
    );
  const partyList = parties(read, snapshot.ledgerGroups || {}, reviewCases);
  if (!partyList)
    caveats.push(
      "No readable ledger list: customers and suppliers are unknown.",
    );
  const photoList = photos(snapshot.photos, items);
  if (!items.length) caveats.push("No readable item rows.");
  if (!snapshot.namingRule || !validNamingRule(snapshot.namingRule))
    caveats.push(
      "No valid business naming rule: business codes are not proposed.",
    );
  caveats.push(
    "Opening stock is a proposal from source quantities. None of it is verified; a physical count or a reviewed method is needed (BRG-007).",
  );
  caveats.push(
    "Prices are source values. No profit, margin or demand forecast is stated.",
  );
  const work =
    customerOrders || karigarJobs
      ? (customerOrders?.length || 0) + (karigarJobs?.length || 0)
      : null;
  const mappings = read.map((r) => r.mapping);
  const attention =
    reviewCases.length > 0 ||
    mappings.some((m) => m.status !== "ready_for_review") ||
    items.some((i) => i.split.status !== "clean" || i.flags.length) ||
    (partyList || []).some(
      (p) => p.gstinCheck !== "valid" && p.gstinCheck !== "missing",
    );
  const body = {
    agent: AGENT_ID,
    agentVersion: "1" as const,
    snapshotId: clean(snapshot.snapshotId),
    asOf: snapshot.asOf,
    status: (!mappings.some((m) => m.status === "ready_for_review")
      ? "unreadable"
      : attention
        ? "needs_attention"
        : "ready_for_review") as M.ImportProposal["status"],
    columnMappings: mappings,
    items,
    reviewCases: reviewCases.sort((a, b) => a.id.localeCompare(b.id)),
    openingStock: {
      state: "unverified_opening" as const,
      note: "Source quantities only. Not a verified opening state; nothing is posted.",
      lines: openingLines,
    },
    inheritedWork: { customerOrders, karigarJobs, excludedClosed: excluded.n },
    parties: partyList,
    photos: photoList,
    checklist: checklist(snapshot.setup, mappings, reviewCases.length, work),
    caveats,
    requiresHumanApproval: true as const,
    authorizedActions: [] as [],
  };
  const safe = redactDeep(body);
  return {
    ...safe,
    fingerprint: hash({ ...snapshot, files }),
    revision: hash(safe),
  };
}

/** Review sheet for the proposal. Cells are neutralised against spreadsheet formulas by the shared csvRow. */
export function proposalReviewCsv(p: M.ImportProposal) {
  const lines = [
    csvRow([
      "Item",
      "Source file",
      "Row",
      "Product",
      "Colour",
      "Size",
      "Design",
      "Split",
      "Proposed code",
      "Source quantity",
      "Opening state",
    ]),
  ];
  for (const i of p.items) {
    const show = (x: M.Part) =>
      x.value ??
      (x.status === "ambiguous"
        ? `ambiguous: ${x.candidates.join(" / ")}`
        : "");
    lines.push(
      csvRow([
        i.name,
        i.source.fileName,
        i.source.row,
        show(i.split.product),
        show(i.split.colour),
        show(i.split.size),
        show(i.split.design),
        i.split.status,
        i.codeProposal.code ?? "",
        i.sourceQuantity ?? "",
        "unverified opening",
      ]),
    );
  }
  return lines.join("\r\n") + "\r\n";
}
