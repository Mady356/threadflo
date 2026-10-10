/**
 * Every message Communications sends, in one place. English for v1; other
 * languages are added as additional entries (and as approved WhatsApp
 * template languages) without touching business logic.
 *
 * Wording rules: never claim pieces were received, accepted or paid unless
 * Production recorded it; never invent a rate.
 */

export type Lang = "en";

export type JobIssuedFacts = {
  shop: string;
  reference: string;
  process: string;
  items: { name: string; quantity: number; unit: string }[];
  materials: { name: string; quantity: number; unit: string }[];
  transformation: boolean;
  due: string | null;
  rate: { agreed: boolean; rate: number | null; basis: "accepted" | "fixed" };
  instructions: string;
};

export type ReceiptFacts = {
  shop: string;
  reference: string;
  lines: { name: string; unit: string; received: number; accepted: number; held: number }[];
  remaining: { name: string; unit: string; quantity: number }[];
};

const money = (n: number) => `₹${n.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;

export function unitLabel(unit: string, n: number) {
  const u = (unit || "").toLowerCase();
  if (["pcs", "pc", "piece", "pieces", "nos", "no"].includes(u)) return n === 1 ? "piece" : "pieces";
  return unit || "units";
}

export const qty = (n: number, unit: string) => `${Math.round(n * 1000) / 1000} ${unitLabel(unit, n)}`;

export function dueLabel(due: string | null) {
  if (!due) return "No due date set";
  const d = new Date(`${due.slice(0, 10)}T00:00:00`);
  if (Number.isNaN(d.getTime())) return `Due ${due}`;
  return `Due ${d.toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short" })}`;
}

export function rateLine(rate: JobIssuedFacts["rate"]) {
  if (!rate.agreed || rate.rate === null) return "Rate not agreed yet. Please confirm with the shop.";
  return rate.basis === "accepted"
    ? `Agreed rate: ${money(rate.rate)} per accepted piece.`
    : `Agreed rate: ${money(rate.rate)} for this job.`;
}

function workSummary(f: JobIssuedFacts) {
  const items = f.items.map((i) => `${qty(i.quantity, i.unit)} ${i.name}`).join(", ");
  return `${f.process}: ${items}`;
}

const trim = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);

export const COPY = {
  en: {
    jobIssued(f: JobIssuedFacts) {
      const lines = [
        `New job ${f.reference} from ${f.shop}.`,
        `${workSummary(f)}.`,
      ];
      if (f.transformation && f.materials.length) {
        lines.push(`Material given: ${f.materials.map((m) => `${m.name} ${qty(m.quantity, m.unit)}`).join(", ")}.`);
      }
      lines.push(`${dueLabel(f.due)}.`, rateLine(f.rate));
      if (f.instructions.trim()) lines.push(`Note: ${trim(f.instructions.trim(), 160)}`);
      lines.push("Reply here when pieces are ready.");
      return lines.join("\n");
    },
    /** Body parameters for the approved job-issued template, in order. */
    jobIssuedParams(f: JobIssuedFacts) {
      return [f.shop, f.reference, trim(workSummary(f), 200), dueLabel(f.due), rateLine(f.rate)];
    },
    receipt(f: ReceiptFacts) {
      const lines = f.lines.length === 1
        ? [
          `${f.shop} recorded ${qty(f.lines[0].received, f.lines[0].unit)} received for ${f.reference}.`,
          `${qty(f.lines[0].accepted, f.lines[0].unit)} accepted.`,
          ...(f.lines[0].held ? [`${qty(f.lines[0].held, f.lines[0].unit)} held for checking.`] : []),
        ]
        : [
          `${f.shop} recorded a receipt for ${f.reference}:`,
          ...f.lines.map((l) => `${l.name}: ${qty(l.received, l.unit)} received, ${qty(l.accepted, l.unit)} accepted${l.held ? `, ${qty(l.held, l.unit)} held for checking` : ""}.`),
        ];
      const left = f.remaining.filter((r) => r.quantity > 0);
      if (!left.length) lines.push("Nothing remains with you for this job.");
      else if (left.length === 1 && f.lines.length === 1) lines.push(`${qty(left[0].quantity, left[0].unit)} remain with you.`);
      else lines.push(`Still with you: ${left.map((r) => `${r.name} ${qty(r.quantity, r.unit)}`).join(", ")}.`);
      return lines.join("\n");
    },
    receiptParams(f: ReceiptFacts) {
      const received = f.lines.map((l) => qty(l.received, l.unit)).join(" + ");
      const outcome = f.lines.map((l) => `${qty(l.accepted, l.unit)} accepted${l.held ? `, ${qty(l.held, l.unit)} held for checking` : ""}`).join("; ");
      const left = f.remaining.filter((r) => r.quantity > 0);
      const remaining = left.length ? left.map((r) => qty(r.quantity, r.unit)).join(" + ") : "Nothing";
      return [f.shop, received, f.reference, outcome, remaining];
    },
    readyAck(p: { quantity: number; unit: string; reference: string; shop: string; total: number }) {
      return [
        `${qty(p.quantity, p.unit)} reported ready for ${p.reference}.`,
        p.total !== p.quantity ? `${qty(p.total, p.unit)} reported ready in total.` : null,
        `${p.shop} has been informed.`,
        "The shop will confirm the pieces when they are received.",
      ].filter(Boolean).join("\n");
    },
    whichJob(p: { quantity: number | null; all: boolean; options: { reference: string; title: string; pending: number; unit: string }[] }) {
      const ask = p.all ? "Which job are the remaining pieces from?" : `Which job are the ${p.quantity} pieces from?`;
      // Workers know their work by item, not by job number; both are listed.
      return [ask, ...p.options.map((o, i) => `${i + 1}. ${o.title} · ${qty(o.pending, o.unit)} with you (${o.reference})`)].join("\n");
    },
    jobChoice(o: { reference: string; title: string; item: string; pending: number; unit: string }, index: number) {
      return { title: trim(`${index + 1}. ${o.item || o.reference}`, 20), description: trim(`${o.title} · ${qty(o.pending, o.unit)} with you · ${o.reference}`, 72) };
    },
    scopeQuestion(p: { quantity: number; previous: number; unit: string; reference: string }) {
      return `You already reported ${qty(p.previous, p.unit)} ready for ${p.reference}. Is ${p.quantity} the total, or ${p.quantity} more?`;
    },
    scopeTotal: (n: number) => `${n} in total`,
    scopeMore: (n: number, total: number) => `${n} more (${total} total)`,
    tooMany(p: { quantity: number; pending: number; unit: string; reference: string }) {
      return `${p.reference} has only ${qty(p.pending, p.unit)} with you. Please check the number and send it again.`;
    },
    alreadyReported(p: { total: number; unit: string; reference: string }) {
      return `Already noted: ${qty(p.total, p.unit)} reported ready for ${p.reference}. The shop has been informed.`;
    },
    noOpenJob: "We couldn't find an open job with pieces still with you. The shop has been informed.",
    optedOut: "You will no longer receive automatic job updates from this shop on WhatsApp. Reply START to turn them back on.",
    optedIn: "Automatic job updates are on again. Reply STOP at any time to turn them off.",
  },
} as const;

export const MENU_BUTTON = { en: "Choose job" } as const;

/** Suggested template bodies to submit for approval (not submitted by Threadflo). */
export const TEMPLATE_SUGGESTIONS = {
  "production.job_issued": {
    name: "threadflo_job_issued",
    category: "UTILITY",
    body: "New job {{2}} from {{1}}.\n{{3}}.\n{{4}}.\n{{5}}\nReply here when pieces are ready.",
    parameters: 5,
  },
  "production.receipt_recorded": {
    name: "threadflo_receipt_recorded",
    category: "UTILITY",
    body: "{{1}} recorded {{2}} received for {{3}}.\n{{4}}.\nStill with you: {{5}}.",
    parameters: 5,
  },
} as const;
