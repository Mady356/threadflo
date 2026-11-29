"use client";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import type { VisitRecord } from "@/lib/threadflo/sales-visit";
import {
  validSalesReturnDocument,
  type SalesReturnDocument,
} from "@/lib/threadflo/sales-return-documents";
import type { RefundState } from "@/lib/threadflo/sales-refunds";
import { validCorrectionRefundState } from "@/lib/threadflo/sales-correction-display";
import {
  returnSourcePresentation,
  validReturnSourcePage,
} from "@/lib/threadflo/sales-return-source-display";
import { Button } from "../ui";
import {
  matchingStoreCreditReturn,
  StoreCreditReturnCard,
  useStoreCreditSource,
} from "./StoreCreditSource";
import "./issued-return-history.css";
const validRows = (record: VisitRecord) =>
  Array.isArray(record.returnDocuments) &&
  record.returnDocuments.every((row) =>
    validSalesReturnDocument(row, record.id),
  ) &&
  (record.returnDocumentsNext == null ||
    (Number.isSafeInteger(record.returnDocumentsNext) &&
      record.returnDocumentsNext > 0));
export function IssuedReturnHistory({ record }: { record: VisitRecord }) {
  return <ScopedIssuedReturnHistory key={record.id} record={record} />;
}
function ScopedIssuedReturnHistory({ record }: { record: VisitRecord }) {
  const sourceRowsValid = validRows(record);
  const [documents, setDocuments] = useState<SalesReturnDocument[]>(() =>
    sourceRowsValid ? record.returnDocuments! : [],
  );
  const [next, setNext] = useState(
    sourceRowsValid ? (record.returnDocumentsNext ?? null) : null,
  );
  const [sourceIssue, setSourceIssue] = useState("");
  const [refunds, setRefunds] = useState<RefundState | null>(null),
    [refundIssue, setRefundIssue] = useState("");
  const [sourceBusy, setSourceBusy] = useState(false),
    [refundBusy, setRefundBusy] = useState(false);
  const credit = useStoreCreditSource(
    record,
    documents.some((d) => d.outcome === "Store credit"),
  );
  const sourceController = useRef<AbortController | null>(null),
    refundController = useRef<AbortController | null>(null);
  useEffect(() => {
    setDocuments(sourceRowsValid ? record.returnDocuments! : []);
    setNext(sourceRowsValid ? (record.returnDocumentsNext ?? null) : null);
    setSourceIssue(
      record.returnDocumentsAvailable === true && !sourceRowsValid
        ? "The saved return documents could not be verified. No details are inferred."
        : record.returned > 0 && record.returnDocumentsAvailable !== true
          ? "Earlier returns remain in their original transaction history. No numbered return is inferred."
          : "",
    );
  }, [
    sourceRowsValid,
    record.id,
    record.revision,
    record.returned,
    record.returnDocumentsAvailable,
    record.returnDocumentsNext,
    record.returnDocuments,
  ]);
  useEffect(
    () => () => {
      sourceController.current?.abort();
      refundController.current?.abort();
    },
    [],
  );
  const readRefunds = useCallback(
    async (offset = 0) => {
      refundController.current?.abort();
      const controller = new AbortController();
      refundController.current = controller;
      setRefundBusy(true);
      setRefundIssue("");
      if (!offset) setRefunds(null);
      try {
        const response = await fetch(
          `/api/sales/refunds?visit=${encodeURIComponent(record.id)}&offset=${offset}`,
          { cache: "no-store", signal: controller.signal },
        );
        const body: unknown = await response.json();
        if (
          !response.ok ||
          !validCorrectionRefundState(body, record.id) ||
          (body.next !== null && body.next <= offset)
        )
          throw Error(
            "Refund history is unavailable. No payout method, amount or reference is inferred.",
          );
        if (!controller.signal.aborted)
          setRefunds((previous) =>
            offset && previous
              ? {
                  ...body,
                  payables: [
                    ...previous.payables,
                    ...body.payables.filter(
                      (row) =>
                        !previous.payables.some((old) => old.id === row.id),
                    ),
                  ],
                  payments: [
                    ...previous.payments,
                    ...body.payments.filter(
                      (row) =>
                        !previous.payments.some((old) => old.id === row.id),
                    ),
                  ],
                }
              : body,
          );
      } catch (error) {
        if (!controller.signal.aborted)
          setRefundIssue((error as Error).message);
      } finally {
        if (!controller.signal.aborted) setRefundBusy(false);
      }
    },
    [record.id],
  );
  const documentKey = documents.map((document) => document.event_id).join(":");
  useEffect(() => {
    if (documentKey) void readRefunds();
    else setRefunds(null);
    return () => refundController.current?.abort();
  }, [documentKey, record.revision, readRefunds]);
  async function olderDocuments() {
    if (next === null || sourceBusy) return;
    sourceController.current?.abort();
    const controller = new AbortController();
    sourceController.current = controller;
    setSourceBusy(true);
    setSourceIssue("");
    try {
      const response = await fetch(
        `/api/sales/return-documents?visit=${encodeURIComponent(record.id)}&offset=${next}`,
        { cache: "no-store", signal: controller.signal },
      );
      const body: unknown = await response.json();
      if (!response.ok || !validReturnSourcePage(body, record.id, next))
        throw Error(
          "Older original returns could not be verified. Existing saved history is retained.",
        );
      if (!controller.signal.aborted) {
        setDocuments((previous) => [
          ...previous,
          ...body.documents.filter(
            (row: SalesReturnDocument) =>
              !previous.some((old) => old.event_id === row.event_id),
          ),
        ]);
        setNext(body.next);
      }
    } catch (error) {
      if (!controller.signal.aborted) setSourceIssue((error as Error).message);
    } finally {
      if (!controller.signal.aborted) setSourceBusy(false);
    }
  }
  return (
    <>
      {documents.length ? (
        <div className="tf-return-source-links">
          {documents.map((document) => {
            const row = returnSourcePresentation(document, refunds);
            const storeCredit = matchingStoreCreditReturn(
              document,
              credit.history,
            );
            if (storeCredit)
              return (
                <StoreCreditReturnCard
                  key={document.event_id}
                  document={document}
                  credit={storeCredit}
                  entity={credit.entity}
                  customer={credit.customer}
                />
              );
            return (
              <div
                key={document.event_id}
                className={`tf-return-source-card${row.payments.length ? " tf-return-source-card-paid" : ""}`}
                data-return-event={document.event_id}
              >
                <strong><Link prefetch={false} href={`/sales/return-documents/${record.id}/${document.event_id}`}>{row.title}</Link></strong>
                <small>{row.summary}</small>
                {row.lineDetails.map((detail) => (
                  <small key={detail}>{detail}</small>
                ))}
                {row.payments.map((payment, index) => (
                  <p key={`${document.event_id}:${index}`}>{payment}</p>
                ))}
              </div>
            );
          })}
        </div>
      ) : !record.returned && !sourceIssue ? (
        <Link
          className="tf-amount-source-entry"
          href={`/sales/sales-returns?visit=${record.id}`}
          data-figma-node="2515:11424"
        >
          <strong>Return goods</strong>
          <span aria-hidden="true">›</span>
        </Link>
      ) : null}
      {sourceIssue ? (
        <p className="tf-return-source-issue" role="alert">
          {sourceIssue}
        </p>
      ) : null}
      {credit.loading ? (
        <p className="tf-return-source-issue" role="status">
          Opening original store-credit document…
        </p>
      ) : null}
      {credit.error ? (
        <p className="tf-return-source-issue" role="status">
          {credit.error}
        </p>
      ) : null}
      {refundIssue ? (
        <div className="tf-return-source-issue" role="status">
          {refundIssue}
          <Button
            variant="navigation"
            disabled={refundBusy}
            onClick={() => void readRefunds()}
          >
            Retry refund history
          </Button>
        </div>
      ) : null}
      {refundBusy ? (
        <p className="tf-return-source-issue" role="status">
          Opening recorded refund history…
        </p>
      ) : null}
      {sourceBusy ? <p role="status">Opening older original returns…</p> : null}
      {next !== null ? (
        <Button
          variant="navigation"
          disabled={sourceBusy}
          onClick={() => void olderDocuments()}
        >
          Load older return documents
        </Button>
      ) : null}
      {refunds?.next !== null && refunds?.next !== undefined ? (
        <Button
          variant="navigation"
          disabled={refundBusy}
          onClick={() => void readRefunds(refunds.next!)}
        >
          Load older refund events
        </Button>
      ) : null}
    </>
  );
}
