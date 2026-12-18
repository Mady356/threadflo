/**
 * Compare two overlapping courier COD exports and one bank credit before and through the Cash V2 importer.
 *
 * Offline (default): maps source columns onto the importer's formats, parses them with the importer's own
 * parser and reports overlap, repeated files, ambiguous identifiers and hand-checkable payout arithmetic.
 * With --import: also runs the real importer against the disposable loopback database named by
 * THREADFLO_INTELLIGENCE_TEST_DATABASE_URL (fixture flags required), replays both exports, and reads back
 * each settlement. Report identifiers are hashed unless --reveal is passed. Nothing is written into the repo.
 *
 *   node --import tsx scripts/cash-sample-check.ts \
 *     --courier OLDER.csv --courier NEWER.csv --bank BANK.csv --map mapping.json [--import] [--reveal] [--out DIR]
 *
 * Real-export compatibility is PENDING (issue #94): the synthetic mapping proves the path, not Palitu's format.
 */
import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { pathToFileURL } from "node:url";
import {
  csvHeaders, parseCashFile, type BankRow, type CodAllocationRow,
} from "../lib/intelligence/cash-reconciliation/import-format";

export type Mapping = {
  courier: Record<string, string>;
  bank: Record<"statement_record" | "settlement_reference" | "booked_at" | "credit_inr", string>;
  status?: Record<string, string>;
  dateFormat?: "YYYY-MM-DD" | "DD-MM-YYYY" | "DD/MM/YYYY";
};
export type Accounts = { bank: string; provider: string };
type Source = { name: string; digest: string; header: string[]; rows: string[][] };

// Fields the importer needs from each courier export, and why. Everything else can be removed before sharing.
export const courierFields: Record<string, { required: boolean; why: string }> = {
  "Allocation ID": { required: true, why: "Joins the same installment across the two exports" },
  "AWB Number": { required: true, why: "Groups installments of one shipment so its collection is counted once" },
  "COD Amount": { required: false, why: "Read for column alignment only; not used in the calculation" },
  "Collected Amount": { required: false, why: "Original collection, counted once per shipment" },
  "Awaiting Remittance": { required: false, why: "Balance still with the courier at export time" },
  "Remittance Number": { required: true, why: "Groups installments into one payout and keeps its bank route stable" },
  "Deductions": { required: false, why: "Separates courier fees from the payout" },
  "Remittance Amount": { required: false, why: "Expected bank payout for a completed installment" },
  "Status": { required: false, why: "Pending versus completed; drives the pending-to-completed transition" },
  "Processed Date": { required: false, why: "Orders completions so the latest balance wins" },
  "Bank Transaction ID": { required: false, why: "Only link from a courier payout to the bank credit (UTR)" },
};
export const bankFields: Record<keyof Mapping["bank"], string> = {
  statement_record: "Bank's own transaction reference, so a repeated statement is recognised",
  settlement_reference: "UTR or narration reference that the courier export also shows",
  booked_at: "Value date",
  credit_inr: "Credit amount; debit rows are skipped",
};

export function parseCsv(text: string) {
  const rows: string[][] = [];
  let row: string[] = [], cell = "", quoted = false;
  text = text.replace(/^﻿/, "");
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") { row.push(cell); cell = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(cell); rows.push(row); row = []; cell = "";
    } else cell += c;
  }
  if (quoted) throw Error("Unterminated quoted field");
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows.filter(r => r.some(v => v.trim()));
}

function source(name: string, text: string): Source {
  const [header, ...rows] = parseCsv(text);
  if (!header) throw Error(`${name}: empty file`);
  return { name, digest: createHash("sha256").update(text).digest("hex"), header: header.map(h => h.trim()), rows };
}

const quote = (v: string) => /[",\r\n]/.test(v) ? `"${v.replaceAll('"', '""')}"` : v;
const amount = (v: string) => v.replace(/[₹,\s]/g, "").replace(/^INR/i, "");
function isoDate(v: string, format: Mapping["dateFormat"] = "YYYY-MM-DD") {
  v = v.trim().split(/[ T]/)[0];
  if (!v || format === "YYYY-MM-DD") return v;
  const [d, m, y] = v.split(format === "DD-MM-YYYY" ? "-" : "/");
  return y && m && d ? `${y}-${m.padStart(2, "0")}-${d.padStart(2, "0")}` : v;
}

function column(src: Source, wanted: string | undefined) {
  return wanted === undefined ? -1 : src.header.findIndex(h => h.toLowerCase() === wanted.toLowerCase());
}

/** Rewrites a source courier export into the importer's allocation-report CSV. */
export function normalizeCourier(src: Source, map: Mapping) {
  const target = csvHeaders.cod_allocations.split(",");
  const index = target.map(field => column(src, map.courier[field] ?? field));
  const missing = target.filter((field, i) => index[i] < 0 && courierFields[field].required);
  const absent = target.filter((field, i) => index[i] < 0 && !courierFields[field].required);
  const used = new Set(index.filter(i => i >= 0));
  const ignored = src.header.filter((_, i) => !used.has(i));
  const lines = src.rows.map(row => target.map((field, i) => {
    let v = index[i] < 0 ? "" : (row[index[i]] ?? "").trim();
    if (/Amount|Remittance$|Deductions/.test(field) && field !== "Remittance Number") v = amount(v);
    if (field === "Status") v = map.status?.[v] ?? v;
    if (field === "Processed Date") v = isoDate(v, map.dateFormat);
    return quote(v);
  }).join(","));
  return { csv: [csvHeaders.cod_allocations, ...lines].join("\n"), missing, absent, ignored };
}

/** Rewrites a bank statement into the importer's bank CSV, keeping credit rows only. */
export function normalizeBank(src: Source, map: Mapping, accounts: Accounts) {
  const index = Object.fromEntries(Object.entries(map.bank).map(([k, v]) => [k, column(src, v)])) as Record<keyof Mapping["bank"], number>;
  const missing = Object.entries(index).filter(([k, i]) => i < 0 && k !== "settlement_reference").map(([k]) => k);
  const used = new Set(Object.values(index));
  const ignored = src.header.filter((_, i) => !used.has(i));
  const credits = src.rows.filter(row => Number(amount(row[index.credit_inr] ?? "")) > 0);
  const lines = credits.map(row => [
    accounts.bank, accounts.provider, row[index.statement_record] ?? "", index.settlement_reference < 0 ? "" : row[index.settlement_reference] ?? "",
    isoDate(row[index.booked_at] ?? "", map.dateFormat), amount(row[index.credit_inr]),
  ].map(v => quote(v.trim())).join(","));
  return { csv: [csvHeaders.bank, ...lines].join("\n"), missing, ignored, skipped: src.rows.length - credits.length };
}

const inr = (paise: string | null | undefined) => paise == null ? "unknown" : `₹${(Number(paise) / 100).toFixed(2)}`;

/** Offline comparison. Pure: no database, no network. */
export function analyzeSample(couriers: { name: string; text: string }[], bank: { name: string; text: string }, map: Mapping, accounts: Accounts) {
  const sources = couriers.map(c => source(c.name, c.text));
  const bankSource = source(bank.name, bank.text);
  const normalized = sources.map(s => ({ name: s.name, digest: s.digest, ...normalizeCourier(s, map) }));
  const bankNormalized = normalizeBank(bankSource, map, accounts);
  const findings: { kind: string; detail: string; ids: string[] }[] = [];
  const parseErrors: string[] = [];
  const parsed = normalized.map(n => {
    try {
      return parseCashFile("cod_allocations", n.csv, accounts) as CodAllocationRow[];
    } catch (e) { parseErrors.push(`${n.name}: ${(e as Error).message}`); return []; }
  });
  let credits: BankRow[] = [];
  try { credits = parseCashFile("bank", bankNormalized.csv) as BankRow[]; }
  catch (e) { parseErrors.push(`${bank.name}: ${(e as Error).message}`); }

  const fileDigests = new Map<string, string>();
  for (const s of sources) {
    if (fileDigests.has(s.digest)) findings.push({ kind: "repeated_file", detail: `${s.name} is byte-identical to ${fileDigests.get(s.digest)}`, ids: [] });
    fileDigests.set(s.digest, s.name);
  }

  // Allocation identity across files.
  const byAllocation = new Map<string, { file: number; row: CodAllocationRow }[]>();
  parsed.forEach((rows, file) => rows.forEach(row => {
    const list = byAllocation.get(row.allocation) ?? [];
    list.push({ file, row }); byAllocation.set(row.allocation, list);
  }));
  const transitions: { allocation: string; states: string[]; change: string }[] = [];
  for (const [allocation, seen] of byAllocation) {
    const within = new Set(seen.map(s => s.file));
    if (within.size < seen.length) findings.push({ kind: "ambiguous_allocation", detail: "Allocation ID appears twice in one export", ids: [allocation] });
    if (new Set(seen.map(s => `${s.row.shipment}|${s.row.remittance}`)).size > 1)
      findings.push({ kind: "ambiguous_allocation", detail: "Allocation ID points to different shipments or remittances; the importer rejects the file", ids: [allocation] });
    const states = seen.map(s => s.row.status ?? "unknown");
    const first = seen[0].row, last = seen.at(-1)!.row;
    const change = seen.length === 1 ? (seen[0].file === 0 ? "only in first export" : "new in later export")
      : first.status === "pending" && last.status === "completed" ? "pending → completed"
      : first.status === last.status && first.remittanceAmount === last.remittanceAmount && first.reference === last.reference && first.date === last.date
        ? (first.awaiting === last.awaiting ? "repeated unchanged" : "repeated, shipment balance restated")
        : "changed (importer will reject unless pending → completed)";
    if (change.startsWith("changed")) findings.push({ kind: "conflicting_repeat", detail: change, ids: [allocation] });
    transitions.push({ allocation, states, change });
  }

  // Settlement references: courier UTR to bank credits.
  const completed = [...byAllocation.values()].map(s => s.at(-1)!.row).filter(r => r.status === "completed");
  const remittancesByRef = new Map<string, Set<string>>();
  for (const r of completed) if (r.reference)
    remittancesByRef.set(r.reference, (remittancesByRef.get(r.reference) ?? new Set()).add(r.remittance));
  for (const [ref, rems] of remittancesByRef) if (rems.size > 1)
    findings.push({ kind: "ambiguous_reference", detail: `One bank reference is claimed by ${rems.size} remittances; Cash will hold the credit for review`, ids: [ref, ...rems] });
  const payouts = [...new Set(completed.map(r => r.remittance))].map(remittance => {
    const rows = completed.filter(r => r.remittance === remittance);
    const expected = rows.every(r => r.remittanceAmount !== null) ? String(rows.reduce((t, r) => t + BigInt(r.remittanceAmount!), 0n)) : null;
    const ref = rows[0].reference;
    const matches = credits.filter(c => ref && c.reference === ref);
    const shared = ref ? (remittancesByRef.get(ref)?.size ?? 0) > 1 : false;
    const credited = matches.length ? String(matches.reduce((t, c) => t + BigInt(c.credit), 0n)) : null;
    return {
      remittance, reference: ref, expected, credited,
      result: !ref ? "no bank reference in export" : shared ? "reference shared, needs review"
        : !matches.length ? "no bank credit in sample" : credited === expected ? "matches" : "differs",
    };
  });
  for (const c of credits) if (!c.reference || !remittancesByRef.has(c.reference))
    findings.push({ kind: "unmatched_credit", detail: "Bank credit reference not found among completed payouts", ids: [c.record] });

  // Shipment collection and balance, by hand, from the latest dated completion.
  const shipments = [...new Set([...byAllocation.values()].map(s => s[0].row.shipment))].map(shipment => {
    const latestRows = [...byAllocation.values()].map(s => s.at(-1)!.row).filter(r => r.shipment === shipment);
    const collected = new Set(latestRows.map(r => r.collected).filter(Boolean));
    const dated = latestRows.filter(r => r.status === "completed" && r.date).sort((a, b) => (a.date! < b.date! ? 1 : -1));
    const balances = new Set(dated.filter(r => r.date === dated[0]?.date).map(r => r.awaiting));
    if (collected.size > 1) findings.push({ kind: "conflicting_collection", detail: "Shipment collection differs between rows", ids: [shipment] });
    return {
      shipment, installments: latestRows.length,
      collected: collected.size === 1 ? [...collected][0] : null,
      balance: balances.size === 1 ? [...balances][0] : null,
    };
  });

  return {
    files: normalized.map(n => ({ name: n.name, digest: n.digest, missing: n.missing, absent: n.absent, ignored: n.ignored })),
    bank: { name: bank.name, missing: bankNormalized.missing, ignored: bankNormalized.ignored, skipped: bankNormalized.skipped, credits: credits.length },
    parseErrors, transitions, payouts, shipments, findings,
    normalized: { couriers: normalized.map(n => n.csv), bank: bankNormalized.csv },
  };
}

/** Runs the real importer against a disposable loopback database, then replays both exports. */
export async function importSample(analysis: ReturnType<typeof analyzeSample>, accounts: Accounts) {
  if (!process.env.THREADFLO_INTELLIGENCE_TEST_DATABASE_URL || process.env.THREADFLO_CASH_RECONCILIATION_FIXTURES !== "1")
    throw Error("--import needs THREADFLO_INTELLIGENCE_TEST_DATABASE_URL (disposable loopback) and THREADFLO_CASH_RECONCILIATION_FIXTURES=1");
  const { importCashFile } = await import("../lib/server/cash-imports");
  const { settlementDetail } = await import("../lib/server/cash-reconciliation");
  const { owner, entity } = await import("./order-operations-fixture");
  const steps: { step: string; outcome: string; added?: number; repeated?: number }[] = [];
  const batches = new Set<string>();
  const run = async (step: string, kind: "bank" | "cod_allocations", csv: string, name: string) => {
    try {
      const r = await importCashFile(owner, entity, kind, csv, name, kind === "bank" ? undefined : accounts);
      r.results.forEach(x => x.batch && batches.add(x.batch));
      steps.push({ step, outcome: "accepted", added: r.results.filter(x => x.added).length, repeated: r.results.filter(x => !x.added).length });
    } catch (e) { steps.push({ step, outcome: `rejected: ${(e as Error).message}` }); }
  };
  const [first, second] = analysis.normalized.couriers;
  const names = analysis.files.map(f => f.name);
  await run("first courier export", "cod_allocations", first, names[0]);
  await run("second courier export", "cod_allocations", second, names[1]);
  await run("bank credit", "bank", analysis.normalized.bank, analysis.bank.name);
  await run("first export repeated", "cod_allocations", first, names[0]);
  await run("second export repeated", "cod_allocations", second, names[1]);
  await run("bank credit repeated", "bank", analysis.normalized.bank, analysis.bank.name);
  const settlements = [];
  for (const batch of batches) {
    const d = await settlementDetail(owner, entity, { batch }, true);
    const shipments = d.payout?.shipments ?? [];
    settlements.push({
      remittance: d.batch.courier_remittance as string,
      status: d.check.status,
      expected: d.check.expectedPaise, verified: d.check.actualPaise, difference: d.check.differencePaise,
      collected: d.payout?.collectedPaise ?? null, balance: d.payout?.awaitingPaise ?? null,
      installments: shipments.reduce((t, s) => t + s.allocations.length, 0),
      case: d.case?.status ?? "none", events: d.events.map(e => e.event),
    });
  }
  return { steps, settlements: settlements.sort((a, b) => a.remittance.localeCompare(b.remittance)) };
}

export function report(analysis: ReturnType<typeof analyzeSample>, imported: Awaited<ReturnType<typeof importSample>> | null, reveal: boolean) {
  const id = (v: string | null | undefined) => !v ? "—" : reveal ? v : "id:" + createHash("sha256").update(v).digest("hex").slice(0, 6);
  const out = ["# Cash V2 sample check", "", "Real-export compatibility: **pending** until an authorized Palitu sample passes this check (issue #94).", "",
    "## Fields", ""];
  for (const f of analysis.files)
    out.push(`- ${f.name} (sha256 ${f.digest.slice(0, 12)}): missing required ${f.missing.join(", ") || "none"}; absent optional ${f.absent.join(", ") || "none"}; ignored columns ${f.ignored.length} (${f.ignored.join(", ") || "none"})`);
  out.push(`- ${analysis.bank.name}: missing ${analysis.bank.missing.join(", ") || "none"}; ${analysis.bank.credits} credit row(s) used, ${analysis.bank.skipped} non-credit row(s) skipped; ignored columns ${analysis.bank.ignored.join(", ") || "none"}`);
  if (analysis.parseErrors.length) out.push("", "## Importer parse errors", "", ...analysis.parseErrors.map(e => `- ${e}`));
  out.push("", "## Installments across exports", "", "| Allocation | States | Change |", "| --- | --- | --- |",
    ...analysis.transitions.map(t => `| ${id(t.allocation)} | ${t.states.join(" → ")} | ${t.change} |`));
  out.push("", "## Payouts against the bank credit (hand calculation)", "", "| Remittance | Bank ref | Expected | Credited | Result |", "| --- | --- | ---: | ---: | --- |",
    ...analysis.payouts.map(p => `| ${id(p.remittance)} | ${id(p.reference)} | ${inr(p.expected)} | ${inr(p.credited)} | ${p.result} |`));
  out.push("", "| Shipment | Installments | Collected (once) | Balance from latest completion |", "| --- | ---: | ---: | ---: |",
    ...analysis.shipments.map(s => `| ${id(s.shipment)} | ${s.installments} | ${inr(s.collected)} | ${inr(s.balance)} |`));
  out.push("", "## Findings", "", ...(analysis.findings.length ? analysis.findings.map(f => `- **${f.kind}**: ${f.detail} ${f.ids.map(id).join(", ")}`) : ["- none"]));
  if (imported) {
    out.push("", "## Real importer (disposable database)", "", "| Step | Outcome | Added | Repeated |", "| --- | --- | ---: | ---: |",
      ...imported.steps.map(s => `| ${s.step} | ${s.outcome} | ${s.added ?? ""} | ${s.repeated ?? ""} |`),
      "", "| Remittance | Cash status | Expected | Verified | Difference | Collected | Courier balance | Case |", "| --- | --- | ---: | ---: | ---: | ---: | ---: | --- |",
      ...imported.settlements.map(s => `| ${id(s.remittance)} | ${s.status} | ${inr(s.expected)} | ${inr(s.verified)} | ${inr(s.difference)} | ${inr(s.collected)} | ${inr(s.balance)} | ${s.case} |`));
  }
  return out.join("\n") + "\n";
}

async function main() {
  const args = process.argv.slice(2);
  const all = (flag: string) => args.flatMap((a, i) => a === flag ? [args[i + 1]] : []);
  const one = (flag: string) => all(flag)[0];
  const couriers = all("--courier"), bankPath = one("--bank"), mapPath = one("--map");
  if (couriers.length !== 2 || !bankPath || !mapPath)
    throw Error("Usage: --courier OLDER.csv --courier NEWER.csv --bank BANK.csv --map mapping.json [--import] [--reveal] [--out DIR]");
  const map = JSON.parse(await readFile(mapPath, "utf8")) as Mapping;
  // Each run gets its own account scope so repeated runs in one database stay independent.
  const run = randomUUID().slice(0, 8);
  const accounts = { bank: (one("--bank-account") ?? "Sample INR account") + " " + run, provider: (one("--courier-account") ?? "Sample courier") + " " + run };
  const read = async (p: string) => ({ name: basename(p), text: await readFile(p, "utf8") });
  const analysis = analyzeSample(await Promise.all(couriers.map(read)), await read(bankPath), map, accounts);
  let imported = null;
  if (args.includes("--import")) {
    imported = await importSample(analysis, accounts);
    const { closeIntelligenceDB } = await import("../lib/server/intelligence-database");
    await closeIntelligenceDB();
  }
  const text = report(analysis, imported, args.includes("--reveal"));
  const dir = one("--out") ?? join(tmpdir(), `cash-sample-check-${run}`);
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, "report.md"), text);
  process.stdout.write(text + `\nReport written to ${join(dir, "report.md")}\n`);
  if (analysis.parseErrors.length || imported?.steps.some(s => s.outcome !== "accepted")) process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  main().catch(e => { console.error(e.message); process.exitCode = 1; });
