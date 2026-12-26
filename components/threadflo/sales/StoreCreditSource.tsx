"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { useAuth } from "@/lib/auth";
import type { VisitRecord } from "@/lib/threadflo/sales-visit";
import { customerUUID } from "@/lib/threadflo/customer-master";
import {
  validSalesReturnDocument,
  type SalesReturnDocument,
} from "@/lib/threadflo/sales-return-documents";
import { returnSourcePresentation } from "@/lib/threadflo/sales-return-source-display";
import {
  loadStoreCreditHistory,
  type StoreCreditDocument,
  type StoreCreditHistory,
} from "@/lib/threadflo/sales-store-credit";
import { money } from "../ui";
import "./store-credit.css";

export function useStoreCreditSource(record: VisitRecord | null, enabled = true) {
  const auth = useAuth(),
    entity = String(record?.document.document.h.company_entity_id || ""),
    party = String(record?.document.document.h.party || ""),
    customer = record?.customer_id || party,
    visit = record?.id || "",
    actor = `${auth.user?.businessId}:${auth.user?.id}`,
    [state, setState] = useState<{
      history: StoreCreditHistory | null;
      loading: boolean;
      error: string;
    }>({ history: null, loading: false, error: "" });
  useEffect(() => {
    const controller = new AbortController();
    setState({ history: null, loading: enabled, error: "" });
    if (!enabled || !visit) return () => controller.abort();
    if (
      !customerUUID.test(entity) ||
      !customerUUID.test(customer) ||
      !customerUUID.test(visit) ||
      (party && party !== customer)
    ) {
      setState({
        history: null,
        loading: false,
        error:
          "Original store-credit customer and store could not be verified.",
      });
      return () => controller.abort();
    }
    void loadStoreCreditHistory(
      { entity, customer, visit },
      0,
      controller.signal,
    )
      .then((history) => {
        if (!controller.signal.aborted)
          setState({ history, loading: false, error: "" });
      })
      .catch((reason) => {
        if (!controller.signal.aborted)
          setState({
            history: null,
            loading: false,
            error:
              (reason as Error).message ||
              "Original store-credit history is unavailable.",
          });
      });
    return () => controller.abort();
  }, [actor, entity, customer, party, visit, record?.revision, enabled]);
  const current =
    state.history &&
    state.history.entity === entity &&
    state.history.customer === customer &&
    state.history.visit === visit;
  return {
    ...state,
    history: current ? state.history : null,
    entity,
    customer,
  };
}

/** Match the true SC and SR from the same immutable operation. A document
 * number is not constructed from an SI label, date, latest master or balance. */
export function matchingStoreCreditReturn(
  document: SalesReturnDocument,
  history: StoreCreditHistory | null,
) {
  if (
    !history ||
    history.visit !== document.visit_id ||
    !validSalesReturnDocument(document, document.visit_id) ||
    document.outcome !== "Store credit"
  )
    return null;
  return (
    history.documents.find(
      (credit) =>
        credit.event_id === document.event_id &&
        credit.visit_id === document.visit_id &&
        credit.source_kind === "return" &&
        credit.snapshot.returnReference === document.reference &&
        credit.snapshot.grants.every(
          (grant) =>
            grant.kind === "return" &&
            document.snapshot.lines.some(
              (line) => line.resolutionId === grant.id,
            ),
        ),
    ) || null
  );
}
export function StoreCreditReturnCard({
  document,
  credit,
  entity,
  customer,
}: {
  document: SalesReturnDocument;
  credit: StoreCreditDocument;
  entity: string;
  customer: string;
}) {
  if (
    !customerUUID.test(entity) ||
    !customerUUID.test(customer) ||
    credit.customer_id !== customer ||
    credit.event_id !== document.event_id ||
    credit.visit_id !== document.visit_id ||
    credit.snapshot.returnReference !== document.reference ||
    !validSalesReturnDocument(document, document.visit_id)
  )
    return null;
  const held = document.snapshot.lines.every(
      (line) => line.disposition === "Hold for check",
    ),
    mixed =
      document.snapshot.lines.some(
        (line) => line.disposition === "Hold for check",
      ) && !held,
    name = credit.snapshot.customer?.trim().split(/\s+/)[0];
  return (
    <Link
      className="tf-store-credit-return-link"
      href={`/sales/customer-account?${new URLSearchParams({ entity, customer, from: document.visit_id })}`}
      data-figma-node={held ? "2529:12615" : "2527:12381"}
    >
      <strong>{returnSourcePresentation(document, null).title}</strong>
      <small>
        {held
          ? `Kept aside · ${credit.reference} · ${money(credit.amount)} credit`
          : mixed
            ? `Mixed dispositions · ${credit.reference} · ${money(credit.amount)} credit`
            : `${credit.reference} · ${money(credit.amount)} store credit${name ? ` · ${name}` : ""}`}
      </small>
    </Link>
  );
}
export function StoreCreditAppliedLinks({
  history,
  visit,
  entity,
  customer,
}: {
  history: StoreCreditHistory | null;
  visit: string;
  entity: string;
  customer: string;
}) {
  if (
    !history ||
    history.entity !== entity ||
    history.customer !== customer ||
    history.visit !== visit ||
    !customerUUID.test(visit)
  )
    return null;
  const grouped = new Map<string, { reference: string; amount: number }>();
  for (const allocation of history.allocations.filter(
    (a) => a.target_visit_id === visit,
  )) {
    const previous = grouped.get(allocation.document_event_id);
    grouped.set(allocation.document_event_id, {
      reference: allocation.reference,
      amount: (previous?.amount || 0) + Math.round(allocation.amount * 100),
    });
  }
  return (
    <>
      {[...grouped].map(([id, allocation]) => (
        <Link
          className="tf-store-credit-applied-link"
          key={id}
          href={`/sales/customer-account?${new URLSearchParams({ entity, customer, from: visit })}`}
          data-figma-node="2527:12638"
        >
          <span>
            Store credit {allocation.reference} ·{" "}
            {money(allocation.amount / 100)} used
          </span>
          <span aria-hidden="true">›</span>
        </Link>
      ))}
    </>
  );
}
