"use client";

import { useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { downloadFiles, handOff } from "@/lib/share/native";
import { fileSafe } from "@/lib/share/filename";
import type { SalesReturnRecord } from "@/lib/threadflo/sales-return-documents";
import { Button, Sheet, TaskHeader } from "../ui";
import "./sales-v2.css";
import { PrimaryActionBar } from "../foundation";

export function SalesReturnDocumentView({
  visit,
  event,
  adjustment = false,
  advance,
  goodsDetails,
}: {
  adjustment?: boolean;
  goodsDetails?: React.ReactNode;
  advance?: {endpoint:string;onBack:()=>void};
  visit: string;
  event: string;
}) {
  const router = useRouter();
  const params = useSearchParams(),
    requestedAccount = params.get("accountReturn"),
    refund = params.get("refund");
  const kind = advance ? "Refund receipt" : adjustment ? "Amount adjustment" : refund ? "Refund receipt" : "Sales return",
    shareLabel = adjustment ? "Share adjustment" : advance || refund ? "Share receipt" : "Share return";
  const endpoint = advance?.endpoint || (adjustment ? "/api/sales/amount-corrections?" + new URLSearchParams({visit, document:event}) :
    `/api/sales/visits/${encodeURIComponent(visit)}/returns/${encodeURIComponent(event)}` +
    (refund ? "?" + new URLSearchParams({ refund }) : ""));
  const [record, setRecord] = useState<SalesReturnRecord | null>(null);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [sharing, setSharing] = useState(false);
  const [preparing, setPreparing] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [message, setMessage] = useState("");
  const back = advance?.onBack || (() =>
    router.push(
      "/sales?" +
        new URLSearchParams({
          visit,
          ...(requestedAccount
            ? { accountReturn: requestedAccount }
            : { context: adjustment ? "correction" : "return" }),
        }),
    ));
  useEffect(() => {
    const controller = new AbortController();
    setRecord(null);
    setFile(null);
    setSharing(false);
    setError("");
    fetch(endpoint, { cache: "no-store", signal: controller.signal })
      .then(async (response) => {
        const body = await response.json();
        if (!response.ok) throw Error(body.error);
        if (!controller.signal.aborted) setRecord(body);
      })
      .catch((error) => {
        if (!controller.signal.aborted) setError(error.message);
      });
    return () => controller.abort();
  }, [endpoint, attempt]);
  async function prepare() {
    if (!record || preparing) return;
    setSharing(true);
    setPreparing(true);
    setMessage("");
    setFile(null);
    try {
      const response = await fetch(
        endpoint + (endpoint.includes("?") ? "&" : "?") + "format=pdf",
        {
          cache: "no-store",
        },
      );
      if (!response.ok) throw Error((await response.json()).error);
      setFile(
        new File(
          [await response.blob()],
          (adjustment ? "Adjustment-" : advance ? "Advance-refund-" : refund ? "Refund-" : "Return-") +
            fileSafe(record.reference) +
            ".pdf",
          { type: "application/pdf" },
        ),
      );
    } catch (error) {
      setMessage(
        error instanceof Error
          ? error.message
          : "Could not prepare the document.",
      );
    } finally {
      setPreparing(false);
    }
  }
  async function share() {
    if (!file || !record) return;
    const result = await handOff(
      { title: record.reference, files: [file] },
      { withText: false },
    );
    setMessage(
      result.status === "shared"
        ? "Share options opened."
        : result.status === "cancelled"
          ? "Share cancelled."
          : result.reason,
    );
  }
  return (
    <section className="sales-v2-collection-task invoice-receipt-summary sales-return-document">
      <TaskHeader
        title={kind}
        context={record?.context || record?.reference}
        onBack={back}
        backLabel="Back"
        backIcon="invoice-wholesale"
      />
      <div className="invoice-receipt-body">
        {record ? (
          <article>
            <p>{record.issuer}</p>
            <h2>{advance ? "Advance refund receipt" : adjustment ? (goodsDetails ? "Amount adjustment · " : "Credit adjustment · ") + record.reference : refund ? kind : kind + " · " + record.reference}</h2>
            <dl>
              {record.rows.map(([label, value], i) => (
                <div key={i}>
                  <dt>{label}</dt>
                  <dd>{value}</dd>
                </div>
              ))}
            </dl>
            {record.notes.map((note, i) => (
              <small key={i}>{note}</small>
            ))}
          </article>
        ) : error ? (
          <>
            <p role="alert">{error}</p>
            <Button onClick={() => setAttempt((a) => a + 1)}>Retry</Button>
          </>
        ) : (
          <p role="status">Opening…</p>
        )}
        {record && goodsDetails}
        {record && (
          <a className="tf-inline-add-action" href={endpoint + (endpoint.includes("?") ? "&" : "?") + "format=pdf"} target="_blank" rel="noreferrer">Open or print PDF ›</a>
        )}
      </div>
      <PrimaryActionBar flow>
        <Button
          variant="primary"
          disabled={!record || preparing}
          onClick={() => void prepare()}
        >
          {shareLabel}
        </Button>
        <Button variant="secondary" onClick={back}>
          Done
        </Button>
      </PrimaryActionBar>
      {sharing && (
        <Sheet title={shareLabel} onClose={() => setSharing(false)}>
          <p>{record?.reference}</p>
          {preparing && <p role="status">Preparing PDF…</p>}
          {message && <p role="status">{message}</p>}
          {file ? (
            <>
              <Button onClick={() => void share()}>Share PDF</Button>
              <Button onClick={() => downloadFiles([file])}>
                Download PDF
              </Button>
            </>
          ) : (
            !preparing && <Button onClick={() => void prepare()}>Retry</Button>
          )}
        </Sheet>
      )}
    </section>
  );
}
