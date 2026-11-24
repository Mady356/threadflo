"use client";
import { useEffect, useState } from "react";
import { Button, TaskHeader, money, NavigationAction } from "../ui";
import { PrimaryActionBar } from "../foundation";
import { ProductionFlow } from "../production/ProductionFlow";
import { purchaseLinkedPDF } from "@/lib/threadflo/purchase-linked-pdf";
import { downloadFiles, handOff } from "@/lib/share/native";
export function PurchaseLinkedShare({
  purchaseId,
  recordId,
  kind,
  onClose,
}: {
  purchaseId: string;
  recordId: string;
  kind: "return" | "adjustment";
  onClose: () => void;
}) {
  const [file, setFile] = useState<File | null>(null),
    [selected, setSelected] = useState(true),
    [error, setError] = useState(""),
    [notice, setNotice] = useState(""),
    [retry, setRetry] = useState(0),
    [url, setUrl] = useState("");
  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    setError("");
    void (async () => {
      const response = await fetch(
          kind === "return"
            ? `/api/purchase-invoices/return-batch?id=${encodeURIComponent(recordId)}`
            : `/api/purchase-invoices/adjustments?purchase=${encodeURIComponent(purchaseId)}`,
          { signal: controller.signal, cache: "no-store" },
        ),
        body = await response.json();
      if (!response.ok) throw Error(body.error);
      let rows: [string, string][];
      if (kind === "return") {
        if (!body.display)
          throw Error("The saved return source is unavailable.");
        const { plan, intent } = body.display;
        rows = [
          ["Supplier", plan.supplier],
          ["Original invoice", plan.invoice],
          ["Return date", intent.date],
          ["Reason", intent.reason],
          ...intent.lines.map((line: any): [string, string] => [
            "Returned",
            `${plan.items.find((item: any) => item.id === line.itemId)?.name || "Original item"} · ${[line.colour, line.size].filter(Boolean).join(" / ")} · ${line.quantity} · ${plan.locations.find((location: any) => location.id === line.location)?.name || "Original location"} · ${money(line.credit)}`,
          ]),
          [
            "Return value",
            money(
              intent.lines.reduce(
                (sum: number, line: any) => sum + line.credit,
                0,
              ),
            ),
          ],
          [
            "Supplier credit note",
            body.creditNote
              ? `${body.creditNote.reference} · ${money(body.creditNote.amount)} · linked (not settlement)`
              : "Awaiting",
          ],
          ["Accounting", body.accounting],
        ];
      } else {
        const record = body.adjustments.find((row: any) => row.id === recordId);
        if (!record) throw Error("Saved correction unavailable.");
        rows = [
          ["Supplier", String(body.document.h.supplier_name || "Supplier")],
          ["Original invoice", String(body.document.h.bill_no || "")],
          ["Correction date", record.accounting_date],
          ["Reason", record.reason],
          ["Amount adjustment", money(record.total_delta)],
          ["Stock movement", "None"],
          [
            "Accounting",
            (
              {
                needs_attention: "Needs attention",
                queued: "Queued",
                acknowledged: "Acknowledged",
                paused: "Paused",
              } as Record<string, string>
            )[record.accounting_status] || "Status unavailable",
          ],
        ];
      }
      const prepared = await purchaseLinkedPDF(
        kind === "return" ? "Purchase return record" : "Amount adjustment",
        recordId,
        rows,
      );
      if (active) setFile(prepared);
    })().catch((failure) => {
      if (active && !controller.signal.aborted) setError(failure.message);
    });
    return () => {
      active = false;
      controller.abort();
    };
  }, [purchaseId, recordId, kind, retry]);
  useEffect(() => {
    if (!file) return;
    const url = URL.createObjectURL(file);
    setUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);
  return (
    <ProductionFlow
      label={kind === "return" ? "Share return" : "Share adjustment"}
      onClose={onClose}
    >
      <TaskHeader
        title={kind === "return" ? "Share return" : "Share adjustment"}
        context="Select individual files"
        onBack={onClose}
      />
      <div
        className="purchase-return-content purchase-return-focused"
        data-figma-node={kind === "return" ? "2387:8239" : "2387:8254"}
      >
        <section className="purchase-return-summary">
          <strong>Documents</strong>
          <small>Selected</small>
          <div className="purchase-financial-row">
            <label>
              <input
                type="checkbox"
                checked={selected}
                onChange={(event) => setSelected(event.target.checked)}
              />
              {kind === "return" ? "Return record" : "Amount adjustment"}
            </label>
            {url ? (
              <a href={url} target="_blank" rel="noopener noreferrer">
                Preview
              </a>
            ) : null}
          </div>
        </section>
        <small>
          Each selected document and photo is shared as its own file.
        </small>
        <NavigationAction
          disabled={!file}
          onClick={() => file && downloadFiles([file])}
        >
          <span>Print / Save PDF</span><span>Open</span>
        </NavigationAction>
        {!file && !error ? <p role="status">Preparing saved record…</p> : null}
        {error ? (
          <p role="alert">
            {error}
            <Button
              variant="navigation"
              onClick={() => setRetry((value) => value + 1)}
            >
              Retry preparation
            </Button>
          </p>
        ) : null}
        {notice ? <p role="status">{notice}</p> : null}
      </div>
      <PrimaryActionBar flow>
        <Button
          variant="primary"
          disabled={!file || !selected}
          onClick={() => {
            if (file)
              void handOff(
                {
                  files: [file],
                  title:
                    kind === "return"
                      ? "Purchase return record"
                      : "Amount adjustment",
                  text: "",
                },
                { withText: false },
              ).then((outcome) =>
                setNotice(
                  outcome.status === "shared"
                    ? "Sharing opened. Delivery is not confirmed."
                    : outcome.status === "cancelled"
                      ? "Sharing cancelled."
                      : outcome.reason,
                ),
              );
          }}
        >
          Share selected files
        </Button>
      </PrimaryActionBar>
    </ProductionFlow>
  );
}
