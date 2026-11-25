"use client";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import {
  validSalesExchangeLink,
  type SalesExchangeLink,
} from "@/lib/threadflo/sales-exchange-links";
import type { VisitRecord } from "@/lib/threadflo/sales-visit";
import { money } from "../ui";
import { Button } from "../ui";
import { validExchangePage } from "@/lib/threadflo/sales-exchange-display";
export { exchangeRecordSettlement } from "@/lib/threadflo/sales-exchange-display";
import "./exchange.css";

const method = (value: string) => (value === "Bank transfer" ? "Bank" : value);
const variants = (link: SalesExchangeLink) =>
  link.replacementLines
    .map((line) =>
      [
        line.name || line.code || "Saved item",
        [line.colour, line.size].filter(Boolean).join(" / "),
      ]
        .filter(Boolean)
        .join(" "),
    )
    .join(" / ");
const topup = (link: SalesExchangeLink) =>
  link.payments.reduce(
    (sum, receipt) => sum + Math.round(receipt.amount * 100),
    0,
  ) / 100;
const receivedMethods = (link: SalesExchangeLink) =>
  [...new Set(link.payments.map((receipt) => method(receipt.method)))].join(
    " + ",
  );
const heldReturn = (link: SalesExchangeLink) =>
  link.returnDocument?.snapshot.lines.some(
    (line) => line.disposition === "Hold for check",
  );

/** Original SI placement, below its immutable source metadata. The actual
 * linked SI/SR/receipt identities are the only source for this contextual card. */
export function ExchangeResultCard({
  link,
  visitId,
}: {
  link: SalesExchangeLink;
  visitId: string;
}) {
  if (
    !validSalesExchangeLink(link, visitId) ||
    link.originalVisitId !== visitId
  )
    return (
      <p role="alert">
        Linked exchange details could not be verified. Reload the original
        invoice.
      </p>
    );
  const extra = topup(link),
    held = heldReturn(link);
  return (
    <Link
      className="tf-exchange-record-card"
      href={`/sales?visit=${link.replacementVisitId}&context=exchange`}
      data-figma-node={
        held
          ? "2523:11780"
          : extra
            ? receivedMethods(link) === "Cash"
              ? "2523:11946"
              : receivedMethods(link) === "Bank"
                ? "2523:11952"
                : "2523:11679"
            : "2523:11674"
      }
    >
      <strong>
        Exchange recorded ·{" "}
        {link.replacementInvoice || "Linked replacement invoice"}
      </strong>
      <small>
        {variants(link)} ·{" "}
        {extra
          ? `${money(extra)} ${receivedMethods(link)} received`
          : `${money(0)} extra`}
      </small>
      <small>
        {[
          link.returnReference,
          link.returnDocument
            ? held
              ? "QC hold, no saleable restock"
              : extra
                ? "linked replacement"
                : "saleable return · linked replacement"
            : "Return document unavailable",
        ]
          .filter(Boolean)
          .join(" · ")}
      </small>
    </Link>
  );
}

/** Replacement SI placement, in place of its generic source metadata block
 * and immediately before the record footer. Financial rows stay with the
 * authoritative invoice component; this helper does not infer cash or credit. */
export function ExchangeRecordDetails({
  record,
  link,
}: {
  record: VisitRecord;
  link: SalesExchangeLink;
}) {
  if (
    !validSalesExchangeLink(link, record.id) ||
    link.replacementVisitId !== record.id
  )
    return (
      <p role="alert">The original exchange link could not be verified.</p>
    );
  const extra = topup(link),
    returned = link.returnDocument?.amount,
    original = link.returnDocument?.snapshot.invoice || "reference unavailable",
    held = heldReturn(link),
    location = link.returnDocument?.snapshot.location;
  return (
    <div className="tf-exchange-record-details">
      <div className="sales-v2-service-record-source">
        <span>
          {returned === undefined
            ? "Exchange return value unavailable"
            : extra
              ? `Return ${money(returned)} + ${receivedMethods(link)} ${money(extra)}`
              : `Exchange value · ${money(returned)}`}
        </span>
        <span>
          {[
            held
              ? "Old piece QC hold"
              : location || "Original location unavailable",
            `original ${original}`,
          ].join(" · ")}
        </span>
      </div>
      <Link
        className="tf-exchange-original-link"
        href={`/sales?visit=${link.originalVisitId}&context=exchange`}
      >
        <span>Original invoice {original}</span>
        <span aria-hidden="true">›</span>
      </Link>
    </div>
  );
}

/** Bounded immutable history, with real older pages rather than a silent
 * first-page truncation or an inferred link from mutable client drafts. */
export function ExchangeRecordHistory({ record }: { record: VisitRecord }) {
  const request = useRef<AbortController | null>(null);
  const initial = {
    available: record.exchangeLinksAvailable,
    links: record.exchangeLinks,
    next: record.exchangeLinksNext ?? null,
  };
  const initialValid = validExchangePage(initial, record.id, 0);
  const [links, setLinks] = useState<SalesExchangeLink[]>(
      initialValid ? initial.links : [],
    ),
    [next, setNext] = useState<number | null>(
      initialValid ? initial.next : null,
    ),
    [error, setError] = useState(
      initialValid
        ? ""
        : "Original exchange history is unavailable. No payment or link is inferred.",
    ),
    [busy, setBusy] = useState(false);
  useEffect(() => {
    request.current?.abort();
    request.current = null;
    setBusy(false);
    const page = {
      available: record.exchangeLinksAvailable,
      links: record.exchangeLinks,
      next: record.exchangeLinksNext ?? null,
    };
    const valid = validExchangePage(page, record.id, 0);
    setLinks(valid ? page.links : []);
    setNext(valid ? page.next : null);
    setError(
      valid
        ? ""
        : "Original exchange history is unavailable. No payment or link is inferred.",
    );
    return () => {
      request.current?.abort();
      request.current = null;
    };
  }, [
    record.id,
    record.exchangeLinks,
    record.exchangeLinksAvailable,
    record.exchangeLinksNext,
  ]);
  async function load(offset: number) {
    if (busy || request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    try {
      const response = await fetch(
          `/api/sales/exchange-links?visit=${record.id}&offset=${offset}`,
          { cache: "no-store", signal: controller.signal },
        ),
        body = await response.json();
      if (controller.signal.aborted) return;
      if (!response.ok || !validExchangePage(body, record.id, offset))
        throw Error(
          body.error ||
            "Original exchange history could not be verified. The saved invoices have not changed.",
        );
      setLinks((old) =>
        offset === 0
          ? body.links
          : [
              ...old,
              ...body.links.filter(
                (row) =>
                  !old.some((saved) => saved.operationId === row.operationId),
              ),
            ],
      );
      setNext(body.next);
      setError("");
    } catch (reason) {
      if (!controller.signal.aborted) setError((reason as Error).message);
    } finally {
      if (request.current === controller) {
        request.current = null;
        setBusy(false);
      }
    }
  }
  return (
    <div className="tf-exchange-record-history">
      {links.map((link) =>
        link.originalVisitId === record.id ? (
          <ExchangeResultCard
            key={link.operationId}
            link={link}
            visitId={record.id}
          />
        ) : (
          <ExchangeRecordDetails
            key={link.operationId}
            record={record}
            link={link}
          />
        ),
      )}
      {error ? (
        <p role="alert">
          {error}
          <Button disabled={busy} onClick={() => void load(next ?? 0)}>
            Reload original exchange history
          </Button>
        </p>
      ) : null}
      {next !== null && !error ? (
        <Button disabled={busy} loading={busy} onClick={() => void load(next)}>
          Load older exchanges
        </Button>
      ) : null}
    </div>
  );
}
