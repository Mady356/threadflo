"use client";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useWorkspaceBootstrap } from "@/lib/workspace-bootstrap";
import { captureJSON } from "@/lib/smart-capture/client";
import { accountingToday } from "@/lib/threadflo/accounting-date";
import {
  purchaseAdjustment,
  type AmountAdjustment,
} from "@/lib/threadflo/purchase-adjustment";
import { type VoucherDocument, number } from "@/lib/threadflo/voucher-config";
import type { PurchaseFinancialState } from "@/lib/threadflo/purchase-financial-basis";
import {
  Button,
  TaskHeader,
  EditableField,
  ActionLink,
  NavigationAction,
  money,
} from "../ui";
import { PrimaryActionBar } from "../foundation";
import "./purchase-return.css";
import { PurchaseLinkedShare } from "./PurchaseLinkedShare";
import { ModuleNavigation } from "../ModuleNavigation";
import { PurchaseLinkedHistory } from "./PurchaseLinkedHistory";
import { PurchaseCreditEvidence } from "./PurchaseCreditEvidence";
type Request = {
  id: string;
  purchaseId: string;
  revision: number;
  target: string;
  value: number;
  reason: string;
  date: string;
  reviewedTotal: number;
  basisVersion?: string;
};
type Source = {
  document: VoucherDocument;
  total: number;
  adjustments: AmountAdjustment[];
  hasReturns: boolean;
  financialState?: PurchaseFinancialState;
};
const dateLabel = (value: string) =>
  value
    ? new Date(`${value}T12:00:00`).toLocaleDateString("en-IN", {
        day: "2-digit",
        month: "short",
        year: "numeric",
      })
    : "";
export function AmountCorrection({
  purchaseId,
  recordId,
}: {
  purchaseId: string;
  recordId?: string;
}) {
  const router = useRouter(),
    workspace = useWorkspaceBootstrap(),
    [source, setSource] = useState<Source | null>(null),
    [target, setTarget] = useState(""),
    [value, setValue] = useState(""),
    [reason, setReason] = useState("Supplier price correction"),
    [step, setStep] = useState<"edit" | "review" | "recorded">("edit"),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [request, setRequest] = useState<Request | null>(null),
    [record, setRecord] = useState<any>(null),
    [retry, setRetry] = useState(0),
    lock = useRef(false);
  const [shareOpen, setShareOpen] = useState(false);
  const content = useRef<HTMLDivElement>(null);
  useEffect(() => {
    content.current?.scrollTo({ top: 0 });
  }, [step]);
  const [history, setHistory] = useState(false),
    [pendingModule, setPendingModule] = useState<string | null>(null);
  const scope = workspace.data
      ? `${workspace.data.business.id}:${workspace.data.user.id}:${workspace.data.activeEntityId}:${purchaseId}`
      : "",
    key = `threadflo:purchase-amount-correction:v1:${scope}`;
  useEffect(() => {
    if (!scope) return;
    try {
      const saved = JSON.parse(localStorage.getItem(key) || "null");
      if (saved) {
        setRequest(saved.request);
        setSource(saved.source);
        setTarget(saved.request.target);
        setValue(String(saved.request.value));
        setReason(saved.request.reason);
        setStep("review");
      }
    } catch {
      setError("Correction recovery unavailable. Keep browser data.");
    }
  }, [key, scope]);
  useEffect(() => {
    if (!scope || request) return;
    const controller = new AbortController();
    void fetch(
      `/api/purchase-invoices/adjustments?purchase=${encodeURIComponent(purchaseId)}`,
      { signal: controller.signal, cache: "no-store" },
    )
      .then(async (response) => {
        const body = await response.json();
        if (!response.ok) throw Error(body.error);
        setSource(body);
        if (recordId) {
          const record = body.adjustments.find(
            (row: any) => row.id === recordId,
          );
          if (!record) throw Error("Recorded correction unavailable.");
          setRecord(record);
          setTarget(record.target);
          setValue(String(record.corrected_value));
          setReason(record.reason);
          setStep("recorded");
        } else
          setTarget(
            (current) => current || `line:${body.document.lines[0]?.id}`,
          );
      })
      .catch((failure) => {
        if (!controller.signal.aborted) setError(failure.message);
      });
    return () => controller.abort();
  }, [scope, purchaseId, recordId, request, retry]);
  const original = target.startsWith("line:")
      ? source?.document.lines.find((line) => line.id === target.slice(5))?.rate
      : source?.document.h[target],
    prior = source?.adjustments.filter((row) => row.target === target).at(-1),
    old = prior ? Number(prior.corrected_value) : number(original);
  let adjustment: ReturnType<typeof purchaseAdjustment> | null =
      step === "recorded" ? record?.tax_snapshot : null,
    issue = "";
  if (step !== "recorded" && source && value !== "")
    try {
      adjustment = purchaseAdjustment(
        source.document,
        source.total,
        source.adjustments,
        target,
        Number(value),
        source.financialState,
      );
    } catch (failure) {
      issue = (failure as Error).message;
    }
  async function confirm() {
    if (!source || !adjustment || busy || lock.current || !scope) return;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      const intent = request || {
        id: crypto.randomUUID(),
        purchaseId,
        revision: source.adjustments.length,
        target,
        value: Number(value),
        reason,
        date: accountingToday(),
        reviewedTotal: adjustment.total,
        basisVersion: source.financialState?.version,
      };
      localStorage.setItem(key, JSON.stringify({ request: intent, source }));
      setRequest(intent);
      const saved = await captureJSON(
        "/api/purchase-invoices/adjustments",
        intent,
        30000,
      );
      if (saved.id !== intent.id)
        throw Error(
          "Correction acknowledgment missing. Retry the saved request.",
        );
      setRecord(saved);
      localStorage.removeItem(key);
      setStep("recorded");
      router.replace(
        `/purchase/purchase-returns?purchase=${purchaseId}&mode=correction&event=${intent.id}`,
      );
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      setBusy(false);
      lock.current = false;
    }
  }
  const reduction = (adjustment?.total || 0) < 0;
  async function resolve() {
    if (!request || busy) return;
    setBusy(true);
    try {
      const result = await captureJSON(
        "/api/purchase-invoices/adjustments",
        { action: "resolve", purchaseId, id: request.id },
        30000,
      );
      if (result.status === "committed") {
        setRecord(result.record);
        setStep("recorded");
        localStorage.removeItem(key);
        setError("");
        router.replace(
          `/purchase/purchase-returns?purchase=${purchaseId}&mode=correction&event=${request.id}`,
        );
      } else if (result.status === "not_committed") {
        localStorage.removeItem(key);
        setRequest(null);
        setSource(null);
        setStep("edit");
        setRetry((value) => value + 1);
        setError(
          "The saved correction did not commit and has been fenced off. Review the current amount before confirming again.",
        );
      } else
        throw Error(
          "Correction status is still uncertain. Keep the saved request.",
        );
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section
      className="purchase-return-workspace"
      data-figma-node={
        step === "edit"
          ? "2387:10003"
          : step === "review"
            ? "2387:10027"
            : "2387:10041"
      }
    >
      <TaskHeader
        title={
          step === "edit"
            ? "Amount correction"
            : step === "review"
              ? "Confirm correction?"
              : "Amount correction recorded"
        }
        context={`${source?.document.h.bill_no || "Original purchase"} · ${source?.hasReturns ? "units kept only" : "amount only"}`}
        onBack={() => {
          if (busy) return;
          if (step === "review") setStep("edit");
          else router.push(`/r/${purchaseId}`);
        }}
      />
      <div
        ref={content}
        className={`purchase-return-content${step === "recorded" ? "" : " purchase-return-focused"}`}
      >
        {error ? (
          <p role="alert">
            {error}
            <Button
              variant="navigation"
              onClick={() => setRetry((value) => value + 1)}
            >
              Retry loading
            </Button>
          </p>
        ) : null}
        {error && request && step !== "recorded" ? (
          <Button
            variant="navigation"
            disabled={busy}
            onClick={() => void resolve()}
          >
            Check original correction state
          </Button>
        ) : null}
        {!source ? <p role="status">Loading original invoice…</p> : null}
        {source?.hasReturns ? (
          <p role="status">
            Applies only to units kept. Earlier returns, the original invoice
            and stock remain unchanged.
          </p>
        ) : null}
        {source && step === "edit" ? (
          <>
            <EditableField label="Line">
              <select
                aria-label="Correction line"
                disabled={Boolean(request)}
                value={target}
                onChange={(event) => {
                  setTarget(event.target.value);
                  setValue("");
                }}
              >
                {source.document.lines.map((line) => (
                  <option key={line.id} value={`line:${line.id}`}>
                    {line.name} · {line.qty} {line.unit || "pcs"}
                  </option>
                ))}
                {(["freight", "packing", "other_ch"] as const).map((key) => (
                  <option key={key} value={key}>
                    {
                      {
                        freight: "Freight",
                        packing: "Packing",
                        other_ch: "Other charges",
                      }[key]
                    }
                  </option>
                ))}
              </select>
            </EditableField>
            <div className="purchase-correction-rates">
              <EditableField label="Original rate (₹)">
                <input aria-label="Original rate" readOnly value={old} />
              </EditableField>
              <EditableField label="Corrected rate (₹)">
                <input
                  aria-label="Corrected rate"
                  type="number"
                  min="0"
                  step="0.01"
                  disabled={Boolean(request)}
                  value={value}
                  onChange={(event) => setValue(event.target.value)}
                />
              </EditableField>
            </div>
            <EditableField label="Reason">
              <input
                aria-label="Correction reason"
                maxLength={1000}
                disabled={Boolean(request)}
                value={reason}
                onChange={(event) => setReason(event.target.value)}
              />
            </EditableField>
            {issue ? <p role="status">{issue}</p> : null}
            {adjustment ? (
              <section className="purchase-return-summary">
                <strong>Adjustment</strong>
                {(["base", "cgst", "sgst", "igst", "other", "total"] as const)
                  .filter(
                    (key) =>
                      key === "base" ||
                      key === "total" ||
                      adjustment![key] !== 0,
                  )
                  .map((key) => (
                    <div className="purchase-financial-row" key={key}>
                      <span>
                        {
                          {
                            base: "Base",
                            cgst: "CGST",
                            sgst: "SGST",
                            igst: "IGST",
                            other: "Rounding / adjustments",
                            total: "Total",
                          }[key]
                        }{" "}
                        {reduction ? "reduction" : "increase"}
                      </span>
                      <span>{money(Math.abs(adjustment![key]))}</span>
                    </div>
                  ))}
              </section>
            ) : null}
          </>
        ) : null}
        {source && adjustment && step !== "edit" ? (
          <>
            <section className="purchase-return-summary">
              <strong>
                {step === "recorded"
                  ? String(source.document.h.supplier_name || "Supplier")
                  : `${money(Math.abs(adjustment.total))} ${reduction ? "reduction" : "increase"}`}
              </strong>
              {step === "recorded" ? (
                <>
                  <small>
                    {dateLabel(String(record?.accounting_date || ""))} · original{" "}
                    {String(source.document.h.bill_no || "")}
                  </small>
                  <div className="purchase-financial-row">
                    <span>
                      {source.document.lines.find(
                        (line) => `line:${line.id}` === target,
                      )?.name ||
                        {
                          freight: "Freight",
                          packing: "Packing",
                          other_ch: "Other charges",
                        }[target as "freight" | "packing" | "other_ch"] ||
                        "Amount"}{" "}
                      rate
                    </span>
                    <span>
                      {money(adjustment.originalValue)} →{" "}
                      {money(adjustment.correctedValue)}
                    </span>
                  </div>
                  <div className="purchase-financial-row">
                    <span>Stock movement</span>
                    <span>None</span>
                  </div>
                </>
              ) : null}
              <div className="purchase-financial-row">
                <span>Original invoice</span>
                <span>{money(source.total)}</span>
              </div>
              <div className="purchase-financial-row">
                <span>
                  {step === "recorded"
                    ? `Amount ${reduction ? "reduction" : "increase"}`
                    : "Linked adjustment"}
                </span>
                <span>
                  {step === "recorded" ? "" : adjustment.total < 0 ? "−" : "+"}
                  {money(Math.abs(adjustment.total))}
                </span>
              </div>
            </section>
            {step === "review" ? (
              <p>Stock stays unchanged.</p>
            ) : (
              <>
                <div className="purchase-financial-row">
                  <span>Accounting</span>
                  <span>
                    {{
                      acknowledged: "Acknowledged",
                      queued: "Queued",
                      paused: "Paused",
                      needs_attention: "Needs attention",
                    }[
                      String(record?.accounting_status) as
                        "acknowledged" | "queued" | "paused" | "needs_attention"
                    ] || "Status unavailable"}
                  </span>
                </div>
                <details>
                  <summary>Accounting details</summary>
                  <p>
                    {record?.accounting_status === "acknowledged"
                      ? "Accounting has acknowledged this adjustment."
                      : record?.accounting_status === "queued"
                        ? "Queued for the configured accounting connection; acknowledgment is pending."
                        : "The adjustment is recorded. Review its accounting status in Bridge."}{" "}
                    No stock was moved and no supplier refund is claimed.
                  </p>
                </details>
                {source.document.sourceUrl ? (
                  <a
                    className="tf-navigation-row"
                    href={source.document.sourceUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    Original supplier invoice <span>View</span>
                  </a>
                ) : null}
                <NavigationAction onClick={() => setHistory(true)}>
                  <span>History &amp; linked records</span>
                  <span>Open</span>
                </NavigationAction>
                {record?.id ? <PurchaseCreditEvidence purchaseId={purchaseId} adjustmentId={record.id} invoice={String(source.document.h.bill_no||"")} supplier={String(source.document.h.supplier_name||"")} /> : null}
              </>
            )}
          </>
        ) : null}
      </div>
      {step !== "recorded" ? (
        <PrimaryActionBar flow>
          <Button
            variant="primary"
            disabled={!adjustment || !reason.trim()}
            loading={busy}
            onClick={() =>
              step === "edit" ? setStep("review") : void confirm()
            }
          >
            {step === "edit"
              ? "Review correction"
              : request
                ? "Check / retry saved correction"
                : "Confirm amount correction"}
          </Button>
        </PrimaryActionBar>
      ) : null}
      {step === "recorded" && record ? (
        <PrimaryActionBar flow>
          <Button variant="primary" onClick={() => setShareOpen(true)}>
            Share adjustment
          </Button>
        </PrimaryActionBar>
      ) : null}
      {shareOpen && record ? (
        <PurchaseLinkedShare
          purchaseId={purchaseId}
          recordId={record.id}
          kind="adjustment"
          onClose={() => setShareOpen(false)}
        />
      ) : null}
      {step === "recorded" ? (
        <div className="purchase-recorded-navigation">
          <ModuleNavigation
            pathname="/purchase"
            pending={pendingModule}
            onNavigate={setPendingModule}
          />
        </div>
      ) : null}
      {history ? (
        <PurchaseLinkedHistory purchaseId={purchaseId} document={source?.document} onClose={() => setHistory(false)} />
      ) : null}
    </section>
  );
}
