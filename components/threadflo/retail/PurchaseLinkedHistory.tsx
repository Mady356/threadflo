"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { Button } from "../ui";
export function PurchaseLinkedHistory({ purchaseId }: { purchaseId: string }) {
  const [events, setEvents] = useState<
      { id: string; at: string; title: string; detail: string; href: string }[]
    >([]),
    [error, setError] = useState(""),
    [retry, setRetry] = useState(0),
    [loading, setLoading] = useState(true);
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError("");
    void fetch(
      `/api/purchase-invoices/linked-records?purchase=${encodeURIComponent(purchaseId)}`,
      { signal: controller.signal, cache: "no-store" },
    )
      .then(async (response) => {
        const body = await response.json();
        if (!response.ok) throw Error(body.error);
        setEvents(body.events);
      })
      .catch((failure) => {
        if (!controller.signal.aborted) setError(failure.message);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [purchaseId, retry]);
  return (
    <>
      {loading ? <p role="status">Loading linked records…</p> : null}
      {error ? (
        <p role="alert">
          {error}
          <Button
            variant="navigation"
            onClick={() => setRetry((value) => value + 1)}
          >
            Retry linked history
          </Button>
        </p>
      ) : null}
      {events.map((event) => (
        <Link className="tf-navigation-row" href={event.href} key={event.id}>
          <span>
            <strong>{event.title}</strong>
            <small>
              {event.detail} · {new Date(event.at).toLocaleString("en-IN")}
            </small>
          </span>
          <img
            src="/approved/icons/filter-chevron.svg"
            width="16"
            height="16"
            alt=""
          />
        </Link>
      ))}
    </>
  );
}
