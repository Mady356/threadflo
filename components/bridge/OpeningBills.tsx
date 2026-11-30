import Link from "next/link";
import { money } from "@/components/threadflo/ui";

import type { OpeningAccount } from "@/lib/threadflo/sales-customer-account";

export function OpeningBills({ account }: { account: OpeningAccount }) {
  const summary = account.openingSummary;
  if (!summary || !(account.originalBills?.length || summary.due || summary.unappliedAdvance || summary.counterpartyCredit)) return null;
  return (
    <details>
      <summary>Verified opening bills and advances</summary>
      <p>Original bills due · {money(summary.due)}</p>
      <p>Unapplied opening advance · {money(summary.unappliedAdvance)}</p>
      <p>Original counterparty credit · {money(summary.counterpartyCredit)}</p>
      {account.originalBills?.map(bill => (
        <p key={bill.line_id}>
          {bill.bill_reference} · {bill.provider === "tally" ? "Tally" : "Zoho Books"} · Due {money(Number(bill.verified_due_minor) / 100)}
          {" · Pending "}{money((Number(bill.reserved_minor) + Number(bill.credit_reserved_minor)) / 100)}
        </p>
      ))}
      <Link href="/more/settings/bridge/migration">Review original bills in Bridge</Link>
    </details>
  );
}
