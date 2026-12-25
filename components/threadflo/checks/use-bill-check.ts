"use client";
import { useEffect, useState } from "react";
import type { BillCheckView } from "@/lib/app-checks/bill";
import { useChecksOn } from "@/lib/app-checks/use-check";
import { captureJSON } from "@/lib/smart-capture/client";
import type { VoucherDocument } from "@/lib/threadflo/voucher-config";

/** Sums on a scanned bill, checked again shortly after an edit. Silent on any failure. */
export function useBillCheck(doc: VoucherDocument): BillCheckView | null {
  const entity = String(doc.h.company_entity_id || "");
  const on = useChecksOn(entity);
  const input = on && doc.extractedInvoice && !doc.confirmed && doc.h.purchase_stage !== "received"
    ? JSON.stringify({
      entity,
      draft: {
        form: doc.form, h: {}, extractedInvoice: doc.extractedInvoice, capturedPurchaseLines: doc.capturedPurchaseLines, sourceTotal: doc.sourceTotal,
        lines: doc.lines.map(({ id, supplierCode, sourcePage, colourGroupId, qty, rate, gst, disc }) => ({ id, supplierCode, sourcePage, colourGroupId, qty, rate, gst, disc })),
      },
    }) : "";
  const [answer, setAnswer] = useState<{ input: string; view: BillCheckView | null }>({ input: "", view: null });
  useEffect(() => {
    if (!input) return;
    let live = true;
    const timer = setTimeout(() => {
      void captureJSON("/api/checks/bill", JSON.parse(input))
        .then((body) => { if (live) setAnswer({ input, view: (body.result as BillCheckView | null) ?? null }); })
        .catch(() => { if (live) setAnswer({ input, view: null }); });
    }, 300);
    return () => { live = false; clearTimeout(timer); };
  }, [input]);
  // Never show an answer about figures that have since changed.
  return input && answer.input === input ? answer.view : null;
}
