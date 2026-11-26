"use client";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useAuth } from "@/lib/auth";
import {
  customerUUID,
  type CustomerContact,
} from "@/lib/threadflo/customer-master";
import { Button, Sheet } from "../ui";
import "./sell-customer-lookup.css";

type Choice = Pick<CustomerContact, "id" | "name" | "phone" | "code" | "type">;
const firstName = (name: string) =>
  name.trim().normalize("NFKC").toLocaleLowerCase().split(/\s+/)[0];

/** Sell's N02/N12/N33 is an identity lookup, not the C30 checkout editor.
 * Names only explain ambiguity; the selected immutable ID is always authoritative. */
export function SellCustomerLookup({
  entity,
  current,
  close,
  select,
  recovery,
  hasItems = false,
}: {
  entity: string;
  current?: string;
  close: () => void;
  select: (customer: Choice) => void;
  recovery: ReactNode;
  hasItems?: boolean;
}) {
  const auth = useAuth(),
    scope = `${auth.user?.businessId}:${auth.user?.id}`;
  const [ready, setReady] = useState(false),
    [recover, setRecover] = useState(false),
    [query, setQuery] = useState(""),
    [rows, setRows] = useState<Choice[]>([]),
    [selected, setSelected] = useState<Choice | null>(null),
    [anchor, setAnchor] = useState<Choice | null>(null),
    [next, setNext] = useState<number | null>(null),
    [offset, setOffset] = useState(0),
    [loading, setLoading] = useState(true),
    [error, setError] = useState(""),
    [attempt, setAttempt] = useState(0);
  const generation = useRef(0);
  useEffect(() => {
    // Never replace a pending create or malformed recovery with a new picker.
    try {
      setRecover(
        localStorage.getItem(`threadflo:customer-create:v1:${scope}`) !== null,
      );
    } catch {
      setRecover(true);
    }
    setReady(true);
  }, [scope]);
  useEffect(() => {
    if (!ready || recover || !entity) return;
    const controller = new AbortController(),
      expected = ++generation.current;
    setLoading(true);
    setError("");
    const timer = window.setTimeout(
      () =>
        void fetch(
          `/api/workspace/customers?${new URLSearchParams({ entity, q: query, offset: String(offset) })}`,
          {
            cache: "no-store",
            signal: controller.signal,
          },
        )
          .then(async (response) => {
            const body = await response.json();
            if (!response.ok) {
              if (
                [401, 403].includes(response.status) &&
                !controller.signal.aborted &&
                expected === generation.current
              ) {
                setRows([]);
                setSelected(null);
                setAnchor(null);
                setNext(null);
              }
              throw Error(body.error || "Customer search unavailable.");
            }
            if (
              !Array.isArray(body.customers) ||
              body.customers.length > 30 ||
              body.customers.some(
                (c: Choice) =>
                  !c ||
                  !customerUUID.test(c.id) ||
                  typeof c.name !== "string" ||
                  typeof c.phone !== "string" ||
                  typeof c.code !== "string" ||
                  !["Retail", "Wholesale"].includes(c.type),
              ) ||
              !(
                body.next === null ||
                (Number.isSafeInteger(body.next) && body.next === offset + 30)
              )
            )
              throw Error(
                "Customer search returned an incomplete source. Retry the lookup.",
              );
            if (controller.signal.aborted || expected !== generation.current)
              return;
            setRows((old) =>
              offset
                ? [
                    ...old,
                    ...body.customers.filter(
                      (c: Choice) => !old.some((o) => o.id === c.id),
                    ),
                  ]
                : body.customers,
            );
            setNext(body.next);
            const existing = body.customers.find(
              (c: Choice) => c.id === current,
            );
            if (existing) {
              setSelected((old) => old || existing);
              setAnchor((old) => old || existing);
            }
          })
          .catch((reason) => {
            if (!controller.signal.aborted && expected === generation.current)
              setError(reason.message);
          })
          .finally(() => {
            if (!controller.signal.aborted && expected === generation.current)
              setLoading(false);
          }),
      query ? 200 : 0,
    );
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [ready, recover, entity, query, offset, current, attempt]);
  if (!ready)
    return (
      <Sheet title="Choose customer" onClose={close}>
        <p role="status">Checking customer recovery…</p>
      </Sheet>
    );
  if (recover) return recovery;
  const ambiguous = Boolean(
    selected &&
      anchor &&
      selected.id !== anchor.id &&
      firstName(selected.name) === firstName(anchor.name) &&
      rows.some((row) => row.id === anchor.id),
  );
  return (
    <div
      className="sales-v2-sell-customer"
      data-figma-node={ambiguous ? "2487:10386" : hasItems ? "2487:9669" : "2490:10112"}
    >
      <Sheet
        title={ambiguous ? "Confirm customer identity" : "Choose customer"}
        onClose={close}
        closeIcon="return-close"
        closeIconSrc="/approved/icons/sell-customer-close.svg"
        initialFocus="container"
      >
        <p className="sell-customer-description">
          {ambiguous
            ? "Multiple customers have similar names. Do not merge their invoices."
            : "Search and select the exact existing customer record."}
        </p>
        <label className="sell-customer-search">
          <span>Search name, phone or customer code</span>
          <input
            autoComplete="off"
            value={query}
            maxLength={150}
            onChange={(event) => {
              setOffset(0);
              setQuery(event.target.value);
            }}
          />
        </label>
        <div className="sell-customer-results" aria-busy={loading}>
          {rows.map((row) => (
            <button
              type="button"
              key={row.id}
              aria-pressed={selected?.id === row.id}
              onClick={() => {
                setSelected(row);
                setAnchor((old) => old || row);
              }}
            >
              <strong>{row.name}</strong>
              <small>
                {[
                  row.code,
                  row.phone
                    ? `Phone •••• ${row.phone.slice(-4)}`
                    : "No phone added",
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </small>
              <small>{row.type} customer</small>
              {selected?.id === row.id ? (
                <span aria-hidden="true">✓</span>
              ) : null}
            </button>
          ))}
          {loading ? <p role="status">Loading customers…</p> : null}
          {error ? (
            <div role="alert">
              <p>{error}</p>
              <Button onClick={() => setAttempt((n) => n + 1)}>
                Retry customer search
              </Button>
            </div>
          ) : null}
          {!loading && !error && !rows.length ? (
            <p>No matching customers.</p>
          ) : null}
          {next !== null ? (
            <Button disabled={loading} onClick={() => setOffset(next)}>
              Load more customers
            </Button>
          ) : null}
        </div>
        <p className="sell-customer-identity">
          {ambiguous && selected && anchor
            ? `${selected.name} is a different customer. Existing ${anchor.name} invoices must never be linked by name alone.`
            : "Use phone or customer ID to verify identity."}
        </p>
        <footer className="sell-customer-footer">
          <strong>
            {selected ? `Selected · ${selected.name}` : "Choose a customer"}
          </strong>
          <Button
            variant="primary"
            disabled={!selected || loading || Boolean(error)}
            onClick={() => {
              if (ambiguous && anchor) setSelected(anchor);
              else if (selected) select(selected);
            }}
          >
            {ambiguous && anchor
              ? `Verify ${anchor.name} instead`
              : selected
                ? `Use ${selected.name}`
                : "Choose a customer"}
          </Button>
          <small>
            Selection never collects old payments or changes this cart.
          </small>
        </footer>
      </Sheet>
    </div>
  );
}
