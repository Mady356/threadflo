// Karigar balances: how much the business owes each karigar (worker) for
// pieces received, less payments and advances already given.
//
//   balance = Σ(pieces received × job rate) − payments − advances
//
// Read-only and deterministic. A receipt synced twice with identical content
// counts once; the same record ID with different content is a contradiction
// that withholds the answer. A negative balance means the karigar holds an
// advance that has not yet been adjusted against work.
import {
  dedupe,
  displayName,
  formatPaise,
  paise,
  revision,
} from "../balance-records";

export type KarigarWorker = { id: string; name?: unknown };
export type KarigarJob = {
  id: string;
  worker: string | null;
  quantity?: unknown;
  rate: unknown;
  status?: string | null;
};
export type KarigarReceipt = {
  id: string;
  job: string;
  quantity: unknown;
  at?: string | null;
};
export type KarigarPayment = {
  id: string;
  worker: string;
  amount: unknown;
  at?: string | null;
  kind?: string | null;
};

export type KarigarInput = {
  source: string;
  collections: {
    workers: string;
    jobs: string;
    receipts: string;
    payments: string;
    advances: string;
  };
  workers: readonly KarigarWorker[];
  jobs: readonly KarigarJob[];
  receipts: readonly KarigarReceipt[];
  /** Null when the payments collection is not available: balances are then unknown. */
  payments: readonly KarigarPayment[] | null;
  /** Null when advances are not recorded: balances exclude advances, with a caveat. */
  advances: readonly KarigarPayment[] | null;
};

export type KarigarBalance = {
  worker: string;
  name: string | null;
  /** Null when a received job has no usable rate. */
  earnedPaise: string | null;
  paidPaise: string;
  advancesPaise: string | null;
  balancePaise: string | null;
  piecesReceived: number;
  /** Negative balance: the karigar holds an advance not yet adjusted against work. */
  holdsUnadjustedAdvance: boolean;
  flags: (
    "rate_missing" | "received_exceeds_job_quantity" | "advances_not_recorded"
  )[];
  jobs: string[];
  fingerprint: string;
  revision: string;
};

export type KarigarResult = {
  status: "complete" | "partial" | "withheld";
  workers: KarigarBalance[];
  conflicts: { kind: "duplicate_id" | "invalid_record"; records: string[] }[];
  /** Receipts counted once although they were synced more than once. */
  repeatedReceipts: string[];
  caveats: string[];
  evidence: string[];
  lines: string[];
  authorizedActions: [];
};

const count = (value: unknown) =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0
    ? value
    : null;

export function karigarBalances(input: KarigarInput): KarigarResult {
  const { source, collections: names } = input;
  const cite = (collection: string, id: string) =>
    `${source}/${collection}/${id}`;
  const workers = dedupe(input.workers);
  const jobs = dedupe(input.jobs);
  const receipts = dedupe(input.receipts);
  const payments = input.payments ? dedupe(input.payments) : null;
  const advances = input.advances ? dedupe(input.advances) : null;
  const jobById = new Map(jobs.records.map((job) => [job.id, job]));

  const duplicate = [
    ...workers.conflicting.map((id) => cite(names.workers, id)),
    ...jobs.conflicting.map((id) => cite(names.jobs, id)),
    ...receipts.conflicting.map((id) => cite(names.receipts, id)),
    ...(payments?.conflicting ?? []).map((id) => cite(names.payments, id)),
    ...(advances?.conflicting ?? []).map((id) => cite(names.advances, id)),
  ];
  const invalid = [
    ...receipts.records
      .filter((r) => count(r.quantity) === null || !jobById.has(r.job))
      .map((r) => cite(names.receipts, r.id)),
    ...[...(payments?.records ?? [])]
      .filter(
        (p) => !p.worker || paise(p.amount) === null || paise(p.amount)! < 0n,
      )
      .map((p) => cite(names.payments, p.id)),
    ...[...(advances?.records ?? [])]
      .filter(
        (p) => !p.worker || paise(p.amount) === null || paise(p.amount)! < 0n,
      )
      .map((p) => cite(names.advances, p.id)),
    // Pieces received on a job with no karigar cannot be attributed to anyone.
    ...jobs.records
      .filter(
        (job) => !job.worker && receipts.records.some((r) => r.job === job.id),
      )
      .map((job) => cite(names.jobs, job.id)),
  ];
  const conflicts: KarigarResult["conflicts"] = [];
  if (duplicate.length)
    conflicts.push({ kind: "duplicate_id", records: duplicate });
  if (invalid.length)
    conflicts.push({ kind: "invalid_record", records: invalid });
  if (conflicts.length || !payments)
    return {
      status: "withheld",
      workers: [],
      conflicts,
      repeatedReceipts: receipts.repeated,
      caveats: [
        conflicts.length
          ? `source_conflict:${source}`
          : `source_missing:${source}`,
      ],
      evidence: conflicts.flatMap((c) => c.records).sort(),
      lines: [
        conflicts.length
          ? "Karigar records contradict each other, so no balances are given until they are corrected."
          : "Karigar payments are not available, so no balance can be worked out.",
      ],
      authorizedActions: [],
    };

  type Account = {
    earned: bigint | null;
    paid: bigint;
    advances: bigint;
    pieces: number;
    jobs: Set<string>;
    flags: Set<KarigarBalance["flags"][number]>;
    evidence: string[];
  };
  const accounts = new Map<string, Account>();
  const account = (worker: string) => {
    let entry = accounts.get(worker);
    if (!entry) {
      entry = {
        earned: 0n,
        paid: 0n,
        advances: 0n,
        pieces: 0,
        jobs: new Set(),
        flags: new Set(),
        evidence: [],
      };
      if (!advances) entry.flags.add("advances_not_recorded");
      accounts.set(worker, entry);
    }
    return entry;
  };
  const evidence = new Set<string>();
  const received = new Map<string, number>();
  for (const receipt of [...receipts.records].sort((x, y) =>
    x.id.localeCompare(y.id),
  )) {
    const job = jobById.get(receipt.job)!;
    const entry = account(job.worker!);
    const pieces = count(receipt.quantity)!;
    const rate = paise(job.rate);
    entry.pieces += pieces;
    entry.jobs.add(job.id);
    received.set(job.id, (received.get(job.id) ?? 0) + pieces);
    if (rate === null || rate < 0n) {
      entry.earned = null;
      entry.flags.add("rate_missing");
    } else if (entry.earned !== null) entry.earned += BigInt(pieces) * rate;
    entry.evidence.push(
      cite(names.receipts, receipt.id),
      cite(names.jobs, job.id),
    );
  }
  for (const [jobId, pieces] of received) {
    const job = jobById.get(jobId)!;
    const ordered = count(job.quantity);
    if (ordered !== null && pieces > ordered)
      account(job.worker!).flags.add("received_exceeds_job_quantity");
  }
  for (const payment of payments.records) {
    const entry = account(payment.worker);
    entry.paid += paise(payment.amount)!;
    entry.evidence.push(cite(names.payments, payment.id));
  }
  for (const advance of advances?.records ?? []) {
    const entry = account(advance.worker);
    entry.advances += paise(advance.amount)!;
    entry.evidence.push(cite(names.advances, advance.id));
  }

  const nameOf = new Map(
    workers.records.map((w) => [w.id, displayName(w.name)]),
  );
  const rows: KarigarBalance[] = [...accounts]
    .sort(([x], [y]) => x.localeCompare(y))
    .map(([worker, e]) => {
      e.evidence.forEach((id) => evidence.add(id));
      const balance =
        e.earned === null
          ? null
          : e.earned - e.paid - (advances ? e.advances : 0n);
      return {
        worker,
        name: nameOf.get(worker) ?? null,
        earnedPaise: e.earned?.toString() ?? null,
        paidPaise: e.paid.toString(),
        advancesPaise: advances ? e.advances.toString() : null,
        balancePaise: balance?.toString() ?? null,
        piecesReceived: e.pieces,
        holdsUnadjustedAdvance: balance !== null && balance < 0n,
        flags: [...e.flags].sort(),
        jobs: [...e.jobs].sort(),
        fingerprint: `karigar-balance:${worker}`,
        revision: revision([
          worker,
          e.earned?.toString() ?? null,
          e.paid.toString(),
          e.advances.toString(),
          [...e.evidence].sort(),
        ]),
      };
    });

  const caveats = new Set<string>();
  if (!advances || rows.some((row) => row.balancePaise === null))
    caveats.add(`source_missing:${source}`);
  const label = (row: KarigarBalance) =>
    row.name ? `${row.name} (${row.worker})` : row.worker;
  const lines = rows.map((row) => {
    if (row.balancePaise === null)
      return `${label(row)}: a received job has no piece rate, so the balance is unknown`;
    const value = BigInt(row.balancePaise);
    const base =
      value > 0n
        ? `You owe ${label(row)} ${formatPaise(value)}`
        : value < 0n
          ? `${label(row)} holds an unadjusted advance of ${formatPaise(-value)} (balance ${formatPaise(value)})`
          : `${label(row)} is settled (₹0.00 due)`;
    const notes = [
      row.flags.includes("advances_not_recorded")
        ? "this excludes advances, which are not recorded"
        : "",
      row.flags.includes("received_exceeds_job_quantity")
        ? "more pieces were received than the job asked for; check the receipts"
        : "",
    ].filter(Boolean);
    return base + (notes.length ? `; ${notes.join("; ")}` : "");
  });
  if (!lines.length)
    lines.push("No karigar has received work, payments or advances on record.");
  if (receipts.repeated.length)
    lines.push(
      `${receipts.repeated.length} receipt${receipts.repeated.length === 1 ? " was" : "s were"} synced more than once and counted once`,
    );

  return {
    status: caveats.size ? "partial" : "complete",
    workers: rows,
    conflicts: [],
    repeatedReceipts: receipts.repeated,
    caveats: [...caveats],
    evidence: [...evidence].sort(),
    lines: lines.map((line) => line + "."),
    authorizedActions: [],
  };
}
