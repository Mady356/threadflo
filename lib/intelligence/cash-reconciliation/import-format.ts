export type ImportKind = "bank" | "cod" | "cod_allocations";
export const MAX_FILE_BYTES = 128 * 1024;
export const MAX_ROWS = 200;
export const csvHeaders = {
  bank: "bank_account,provider_account,statement_record,settlement_reference,booked_at,credit_inr",
  cod: "bank_account,courier_account,remittance_id,settlement_reference,reported_at,order_reference,collected_inr,deduction_inr",
  cod_allocations: "Allocation ID,AWB Number,COD Amount,Collected Amount,Awaiting Remittance,Remittance Number,Deductions,Remittance Amount,Status,Processed Date,Bank Transaction ID",
};
export class InvalidCashFile extends Error {}
export type BankRow = {
  kind: "bank";
  line: number;
  bank: string;
  provider: string;
  record: string;
  reference: string;
  date: string;
  credit: string;
};
export type CodRow = {
  kind: "cod";
  line: number;
  bank: string;
  provider: string;
  remittance: string;
  reference: string;
  date: string;
  order: string;
  collected: string;
  deduction: string;
};

export type ReportScope = { bank: string; provider: string };
export type CodAllocationRow = ReportScope & {
  kind: "cod_allocations";
  line: number;
  allocation: string;
  shipment: string;
  remittance: string;
  collected: string | null;
  awaiting: string | null;
  deduction: string | null;
  remittanceAmount: string | null;
  status: "completed" | "pending" | null;
  date: string | null;
  reference: string | null;
};

function fail(line: number, message: string): never {
  throw new InvalidCashFile(`Row ${line}: ${message}`);
}

function fields(line: string, number: number) {
  const values: string[] = [];
  const cell = /(?:"((?:[^"]|"")*)"|([^",]*))(,|$)/gy;
  while (true) {
    const match = cell.exec(line);
    if (!match) fail(number, "Invalid CSV quoting.");
    const value = (match[1]?.replaceAll('""', '"') ?? match[2]).trim();
    if (value.length > 120 || /[\u0000-\u001f\u007f]/.test(value))
      fail(number, "Use fields of up to 120 printable characters.");
    values.push(value);
    if (!match[3]) return values;
  }
}

function paise(value: string, line: number, zero = false) {
  if (!/^\d{1,15}(\.\d{1,2})?$/.test(value)) fail(line, "Use INR amounts with up to two decimals.");
  const [whole, fraction = ""] = value.split(".");
  const amount = BigInt(whole) * 100n + BigInt(fraction.padEnd(2, "0"));
  if (!zero && !amount) fail(line, "A credit or collection must be positive.");
  return String(amount);
}

function dateAt(date: string, line: number) {
  const parsed = new Date(date + "T00:00:00Z");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date.startsWith("0000") ||
    !Number.isFinite(+parsed) || parsed.toISOString().slice(0, 10) !== date) {
    fail(line, "Use a valid YYYY-MM-DD date.");
  }
  return date;
}

function reportAccount(value: string | undefined) {
  const account = value?.trim();
  if (!account || account.length > 120 || /[\u0000-\u001f\u007f]/.test(account))
    throw new InvalidCashFile("Enter the report’s bank and courier accounts, using up to 120 printable characters each.");
  return account;
}

function allocationRow(cells: string[], line: number, scope: ReportScope): CodAllocationRow {
  const [allocation, shipment, , collected, awaiting, remittance, deduction, remittanceAmount, rawStatus, date, reference] = cells;
  if (!allocation || !shipment || !remittance) fail(line, "Allocation ID, AWB and remittance number are required.");
  const status = rawStatus ? rawStatus.toLowerCase() : null;
  if (status !== null && status !== "completed" && status !== "pending") fail(line, "Use Completed or Pending for the payout status.");
  const optionalAmount = (value: string) => value ? paise(value, line, true) : null;
  return {
    ...scope, kind: "cod_allocations", line, allocation, shipment, remittance,
    collected: optionalAmount(collected), awaiting: optionalAmount(awaiting),
    deduction: optionalAmount(deduction), remittanceAmount: optionalAmount(remittanceAmount),
    status, date: date ? dateAt(date, line) : null, reference: reference || null,
  };
}

export function parseCashFile(kind: ImportKind, csv: string, accounts?: ReportScope): (BankRow | CodRow | CodAllocationRow)[] {
  if (new TextEncoder().encode(csv).length > MAX_FILE_BYTES) throw new InvalidCashFile("File exceeds 128 KiB.");
  const lines = csv.replace(/^\uFEFF/, "").split(/\r?\n/);
  if (lines.at(-1) === "") lines.pop();
  if (lines.shift() !== csvHeaders[kind])
    throw new InvalidCashFile("Use the column header shown in the import form.");
  if (!lines.length || lines.length > MAX_ROWS) throw new InvalidCashFile("Include 1 to 200 data rows.");
  const scope = kind === "cod_allocations"
    ? { bank: reportAccount(accounts?.bank), provider: reportAccount(accounts?.provider) } : null;
  const columnCount = csvHeaders[kind].split(",").length;
  return lines.map((raw, index) => {
    const line = index + 2;
    const cells = fields(raw, line);
    if (cells.length !== columnCount) fail(line, "Wrong number of columns.");
    if (scope) return allocationRow(cells, line, scope);

    if (cells.some((value, i) => !value && !(kind === "bank" && i === 3)))
      fail(line, "A required field is empty.");
    const [bank, provider, id, reference, date] = cells;
    dateAt(date, line);
    if (kind === "bank")
      return { kind, bank, provider, record: id, reference, date, credit: paise(cells[5], line), line };
    const collected = paise(cells[6], line);
    const deduction = paise(cells[7], line, true);
    if (BigInt(deduction) > BigInt(collected)) fail(line, "Deduction exceeds collection.");
    return { kind: "cod", bank, provider, remittance: id, reference, date, order: cells[5], collected, deduction, line };
  });
}
