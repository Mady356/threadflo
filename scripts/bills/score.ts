// Measures how well bills are read, on real bills that stay on this computer.
//   npm run bills:read  -- "/path/to/folder"   reads every bill there and writes answers.csv beside them
//   npm run bills:score -- "/path/to/folder"   after a person has corrected answers.csv, prints how often each field was right
// Reading sends the bills to OpenAI, as the app does. The score holds counts only, so it is safe to share; the CSV is not.
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { extname, join } from "node:path";
import type { Invoice } from "../../lib/vision/contracts";

const MIME: Record<string, string> = { ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".webp": "image/webp", ".pdf": "application/pdf" };
export type Row = { file: string; field: string; read: string; right: string };
const text = (value: unknown) => (value === null || value === undefined ? "" : String(value));

/** The facts a shop acts on, one row each. */
export function facts(file: string, bill: Invoice): Row[] {
  const rows: [string, unknown][] = [
    ["Supplier", bill.supplier.name], ["Supplier GSTIN", bill.supplier.gstin], ["Bill number", bill.invoice.invoice_number], ["Bill date", bill.invoice.invoice_date],
    ["Number of item lines", bill.items.length],
    ...bill.items.flatMap((item, i): [string, unknown][] => [[`Item ${i + 1} name`, item.description], [`Item ${i + 1} code`, item.supplier_item_code], [`Item ${i + 1} quantity`, item.quantity], [`Item ${i + 1} rate`, item.rate], [`Item ${i + 1} GST %`, item.gst_percent]]),
    ["Total tax", bill.totals.tax], ["Bill total", bill.totals.grand_total],
  ];
  return rows.map(([field, value]) => ({ file, field, read: text(value), right: "" }));
}

const cell = (value: string) => { const safe = /^[=+\-@]./.test(value) && !/^-?[\d.]+$/.test(value) ? `'${value}` : value; return /[",\n']/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe; };
export const toCsv = (rows: Row[]) => `\uFEFFfile,field,read by Threadflo,right answer (only if wrong; - if not on the bill)\n${rows.map((r) => [r.file, r.field, r.read, r.right].map(cell).join(",")).join("\n")}\n`;
export function fromCsv(csv: string): Row[] {
  const lines: string[][] = [[""]]; let quoted = false;
  const body = csv.replace(/^\uFEFF/, "").replaceAll("\r\n", "\n");
  for (let i = 0; i < body.length; i++) {
    const c = body[i], line = lines[lines.length - 1];
    if (quoted) { if (c === '"' && body[i + 1] === '"') { line[line.length - 1] += '"'; i++; } else if (c === '"') quoted = false; else line[line.length - 1] += c; }
    else if (c === '"') quoted = true; else if (c === ",") line.push(""); else if (c === "\n") lines.push([""]); else line[line.length - 1] += c;
  }
  return lines.slice(1).filter((l) => l.length >= 4).map(([file, field, read, right]) => ({ file, field, read: read.trim(), right: right.trim() }));
}

/** Blank means the reading was right. "-" means the bill does not say it. Commas, spaces, ₹ and capitals never count as a mistake. */
const plain = (value: string) => { const v = value.toLowerCase().replace(/[₹,\s]/g, "").replace(/^rs\.?/, ""); return v !== "" && !Number.isNaN(Number(v)) ? String(Number(v)) : v; };
const correct = (row: Row) => !row.right || (row.right === "-" ? row.read === "" : plain(row.right) === plain(row.read));

export function score(rows: Row[]): string {
  const fields = new Map<string, [number, number]>(), bills = new Map<string, boolean>();
  for (const row of rows) {
    const name = row.field.replace(/^Item \d+ /, "Item "), ok = correct(row), count = fields.get(name) ?? [0, 0];
    fields.set(name, [count[0] + Number(ok), count[1] + 1]); bills.set(row.file, (bills.get(row.file) ?? true) && ok);
  }
  const all = [...fields.values()].reduce((a, b) => [a[0] + b[0], a[1] + b[1]], [0, 0]), out = (label: string, [ok, n]: [number, number] | number[]) => `${label.padEnd(24)} ${ok} of ${n}${n >= 10 ? ` (${Math.round((ok / n) * 100)}%)` : ""}`;
  return [`Bills: ${bills.size}. Read with no mistake at all: ${[...bills.values()].filter(Boolean).length}.`, "", ...[...fields].map(([name, count]) => out(name, count)), "", out("Everything", all)].join("\n");
}

async function main() {
  const [command, folder] = process.argv.slice(2), sheet = join(folder ?? "", "answers.csv");
  if (!folder || !existsSync(folder) || !["read", "score"].includes(command)) throw Error('Use: npm run bills:read -- "/path/to/folder", then npm run bills:score -- "/path/to/folder"');
  if (command === "score") {
    if (!existsSync(sheet)) throw Error("There is no answers.csv in that folder. Run bills:read first.");
    console.log(score(fromCsv(readFileSync(sheet, "utf8")))); return;
  }
  if (existsSync(sheet)) throw Error("answers.csv is already there. Move it first, so corrections are not lost.");
  const { documentExtractionService } = await import("../../lib/server/vision-provider"), { visionModel } = await import("../../lib/server/ai-model"), { prepareInvoiceImage } = await import("../../lib/intelligence/image-quality");
  const files = readdirSync(folder).filter((f) => MIME[extname(f).toLowerCase()]).sort(), rows: Row[] = [];
  let tokensIn = 0, tokensOut = 0, failed = 0;
  console.log(`Reading ${files.length} bill(s) with ${visionModel()}.`);
  for (const file of files) {
    const started = Date.now();
    try {
      const ready = await prepareInvoiceImage(readFileSync(join(folder, file)), MIME[extname(file).toLowerCase()]);
      if (ready.unreadable) throw Error("too blurry to read");
      const bill = await documentExtractionService.extract([{ mime: ready.mime, name: "bill", bytes: ready.buffer }], (u) => { tokensIn += u.input_tokens ?? 0; tokensOut += u.output_tokens ?? 0; });
      rows.push(...facts(file, bill)); console.log(`  ${file}: ${bill.items.length} line(s), ${Math.round((Date.now() - started) / 1000)}s`);
    } catch (error) { failed++; rows.push({ file, field: "Could be read", read: "no", right: "yes" }); console.log(`  ${file}: ${error instanceof Error ? error.message : "failed"}`); }
  }
  writeFileSync(sheet, toCsv(rows), { mode: 0o600 });
  console.log(`\nDone. Not read: ${failed}. Tokens in ${tokensIn}, out ${tokensOut}.\nOpen ${sheet}, compare each line with the bill and fill the last column where it is wrong. Then run bills:score.`);
}
if (process.argv[1]?.endsWith("bills/score.ts")) main().catch((error) => { console.error(error.message); process.exitCode = 1; });
