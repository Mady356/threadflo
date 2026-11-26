"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useAuth } from "@/lib/auth";
import { customerUUID } from "@/lib/threadflo/customer-master";
import {
  appendStoreCreditHistory,
  loadStoreCreditHistory,
  storeCreditAllocationActivity,
  storeCreditItemLabel,
  type StoreCreditHistory,
} from "@/lib/threadflo/sales-store-credit";
import { Button, TaskHeader, money } from "../ui";
import "./store-credit.css";

/** SC09/SC15 are a real customer account, not a projection of today's stock
 * or a demo sale. Source SC/SR/SI references come only from saved documents. */
export function SalesCreditAccount() {
  const auth = useAuth(),
    params = useSearchParams();
  const entity = params.get("entity") || "",
    customer = params.get("customer") || "",
    from = params.get("from") || "",
    sourceContext = params.get("view") === "source";
  return (
    <CreditAccountForScope
      key={`${auth.user?.businessId}:${auth.user?.id}:${entity}:${customer}`}
      entity={entity}
      customer={customer}
      from={from}
      sourceContext={sourceContext}
    />
  );
}
function CreditAccountForScope({
  entity,
  customer,
  from,
  sourceContext,
}: {
  entity: string;
  customer: string;
  from: string;
  sourceContext: boolean;
}) {
  const router = useRouter();
  const [history, setHistory] = useState<StoreCreditHistory | null>(null),
    [contact, setContact] = useState<{ name: string; phone: string } | null>(
      null,
    ),
    [error, setError] = useState(""),
    [loading, setLoading] = useState(true),
    [olderBusy, setOlderBusy] = useState(false),
    [olderError, setOlderError] = useState("");
  const controller = useRef<AbortController | null>(null),
    olderController = useRef<AbortController | null>(null);
  const scopeValid =
    customerUUID.test(entity) &&
    customerUUID.test(customer) &&
    (!from || customerUUID.test(from));
  const read = useCallback(async () => {
    controller.current?.abort();
    const request = new AbortController();
    controller.current = request;
    setLoading(true);
    setError("");
    setHistory(null);
    setContact(null);
    if (!scopeValid) {
      setError(
        "Choose the original customer and store. No account details are inferred.",
      );
      setLoading(false);
      return;
    }
    try {
      const [account, profileResponse] = await Promise.all([
        loadStoreCreditHistory({ entity, customer }, 0, request.signal),
        fetch(
          `/api/sales/customer-profile?${new URLSearchParams({ entity, customer, offset: "0" })}`,
          { cache: "no-store", signal: request.signal },
        ),
      ]);
      const profile = await profileResponse.json(),
        c = profile?.customer;
      if (
        !profileResponse.ok ||
        !c ||
        c.id !== customer ||
        typeof c.name !== "string" ||
        !c.name.trim() ||
        typeof c.phone !== "string"
      )
        throw Error(
          "The original customer's details could not be verified. No name or phone is inferred.",
        );
      if (!request.signal.aborted) {
        setHistory(account);
        setContact({ name: c.name, phone: c.phone });
      }
    } catch (reason) {
      if (!request.signal.aborted)
        setError(
          (reason as Error).message || "Customer credit is unavailable.",
        );
    } finally {
      if (!request.signal.aborted) setLoading(false);
    }
  }, [entity, customer, scopeValid]);
  useEffect(() => {
    void read();
    return () => {
      controller.current?.abort();
      olderController.current?.abort();
    };
  }, [read]);
  async function older() {
    if (!history || history.next === null || olderBusy) return;
    olderController.current?.abort();
    const request = new AbortController();
    olderController.current = request;
    setOlderBusy(true);
    setOlderError("");
    try {
      const page = await loadStoreCreditHistory(
        { entity, customer },
        history.next,
        request.signal,
      );
      if (!request.signal.aborted)
        setHistory((old) => (old ? appendStoreCreditHistory(old, page) : page));
    } catch (reason) {
      if (!request.signal.aborted) setOlderError((reason as Error).message);
    } finally {
      if (!request.signal.aborted) setOlderBusy(false);
    }
  }
  const latest = history?.allocations.toSorted(
    (a, b) => Date.parse(b.created_at) - Date.parse(a.created_at),
  )[0];
  const source =
    history?.documents.find((d) => d.remaining > 0) || history?.documents[0];
  const sourceDocuments =
    history?.documents.filter((d) => d.visit_id === from) || [];
  const sourceVerified = Boolean(
    sourceContext &&
    from &&
    history?.next === null &&
    history.documents.length === 1 &&
    sourceDocuments.length === 1 &&
    sourceDocuments[0].source_kind === "return" &&
    sourceDocuments[0].remaining === history.available &&
    sourceDocuments[0].snapshot.returnReference,
  );
  const shortName = contact?.name.trim().split(/\s+/)[0] || "Customer";
  const activities = history
    ? [
        ...history.documents.map((d) => ({
          id: `document:${d.event_id}`,
          at: d.created_at,
          title: `${d.reference} · Store credit issued`,
          amount: d.amount,
          detail:
            d.source_kind === "return"
              ? `From ${d.snapshot.lines.map((l) => `${l.quantity} returned ${l.name || l.code || "item"}`).join(" + ")}`
              : d.source_kind === "advance"
                ? `From order advance · ${d.snapshot.order}`
                : d.snapshot.invoice
                  ? `From amount correction · ${d.snapshot.invoice}`
                  : "From recorded amount correction",
        })),
        ...storeCreditAllocationActivity(history.allocations).map((a) => ({
          id: `allocation:${a.event_id}:${a.grant_id}`,
          at: a.created_at,
          title: `${a.target_invoice || "Recorded invoice"} · Applied to new sale`,
          amount: -a.amount,
          detail: a.items.map(storeCreditItemLabel).join(" + "),
        })),
      ].sort(
        (a, b) =>
          Date.parse(a.at) - Date.parse(b.at) || a.id.localeCompare(b.id),
      )
    : [];
  return (
    <section
      className="tf-credit-account"
      data-figma-node={
        sourceContext
          ? "2548:13433"
          : history?.available === 0
            ? "2527:12640"
            : "2527:12386"
      }
    >
      <TaskHeader
        title="Customer account"
        backIcon="invoice-wholesale"
        back={
          from && customerUUID.test(from)
            ? `/sales?visit=${from}&context=return`
            : "/sales"
        }
      />
      <div className="tf-credit-account-scroll">
        {loading ? (
          <p role="status">Opening the original customer account…</p>
        ) : null}
        {error ? (
          <div className="tf-credit-notice" role="alert">
            <p>{error}</p>
            <Button onClick={() => void read()}>Reload customer credit</Button>
          </div>
        ) : null}
        {history && contact ? (
          <>
            <h2>{contact.name}</h2>
            <p className="tf-credit-account-contact">
              {contact.phone ? `•••• ${contact.phone.slice(-4)} · ` : ""}
              Existing customer
            </p>
            <section className="tf-credit-account-summary">
              <span>Available store credit</span>
              <strong>{money(history.available)}</strong>
              <small>
                {history.available > 0
                  ? source?.snapshot.returnReference
                    ? `From return ${source.snapshot.returnReference}`
                    : source?.source_kind === "advance"
                      ? `From order advance · ${source.snapshot.order}`
                      : source?.snapshot.invoice
                        ? `From ${source.snapshot.invoice}`
                        : "Earlier credit · original source history retained"
                  : latest?.target_invoice
                    ? `Used on invoice ${latest.target_invoice}`
                    : "No available store credit"}
              </small>
            </section>
            <section className="tf-credit-account-activity">
              <h3>Activity</h3>
              {activities.length ? (
                activities.map((activity) => (
                  <div className="tf-credit-account-entry" key={activity.id}>
                    <strong>{activity.title}</strong>
                    <b>
                      {activity.amount < 0 ? "−" : "+"}
                      {money(Math.abs(activity.amount))}
                    </b>
                    <small>
                      {activity.detail || "Recorded source details unavailable"}
                    </small>
                  </div>
                ))
              ) : (
                <p role="status">
                  No numbered credit documents are available. Earlier balances
                  are not given invented references.
                </p>
              )}
              {olderError ? (
                <p className="tf-credit-notice" role="alert">
                  {olderError}
                </p>
              ) : null}
              {history.next !== null ? (
                <Button disabled={olderBusy} onClick={() => void older()}>
                  {olderBusy
                    ? "Opening older credit activity…"
                    : "Older credit activity"}
                </Button>
              ) : null}
            </section>
          </>
        ) : null}
      </div>
      {history && contact ? (
        <footer className="tf-credit-account-footer">
          <strong>
            {shortName} · {money(history.available)}{" "}
            {sourceContext
              ? "store credit"
              : history.available > 0
                ? "credit available"
                : "credit left"}
          </strong>
          <Button
            variant="primary"
            disabled={
              sourceContext
                ? !sourceVerified
                : history.available === 0 && !latest
            }
            onClick={() =>
              router.push(
                sourceVerified
                  ? `/sales?visit=${from}&context=return`
                  : history.available === 0 && latest
                    ? `/sales?visit=${latest.target_visit_id}`
                    : `/sales?customer=${customer}&entity=${entity}&startNew=1`,
              )
            }
          >
            {sourceContext
              ? "View source invoice"
              : history.available === 0
                ? "View issued invoice"
                : "Review next sale"}
          </Button>
          <small>
            {sourceContext
              ? sourceVerified
                ? `Credit from ${sourceDocuments[0].snapshot.returnReference} and ${sourceDocuments[0].reference} only.`
                : "The original source could not be verified on this page."
              : history.available > 0
                ? "Next checkout can apply this credit"
                : latest?.target_invoice
                  ? `Credit used only on ${latest.target_invoice}`
                  : "No new receipt or invoice is created here."}
          </small>
        </footer>
      ) : null}
    </section>
  );
}
