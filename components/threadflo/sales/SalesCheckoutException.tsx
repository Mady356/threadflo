"use client";
import { useEffect, useState } from "react";
import type { SalesVisit } from "@/lib/threadflo/sales-visit";
import { number } from "@/lib/threadflo/voucher-config";
import { pieceMatchesRequested } from "@/lib/threadflo/sales-variant";
import type { RetailPiece } from "@/lib/threadflo/retail-workflow";
import { saleTax } from "@/lib/tax/sales";
import { TaskHeader, Button } from "../ui";

type Place = { id: string; name: string };
/** Exceptions are draft-only read projections. Counts are fetched from scoped
 * eligible stock, never inferred from a stale catalogue or another godown. */
export function SalesCheckoutException({
  kind,
  visit,
  locations,
  location,
  busy,
  error,
  back,
  edit,
  keepDraft,
}: {
  kind: "stock" | "tax";
  visit: SalesVisit;
  locations: Place[];
  location: string;
  busy: boolean;
  error: string;
  back: () => void;
  edit: () => void;
  keepDraft: () => void;
}) {
  const [rows, setRows] = useState<
      { place: Place; quantity: number; more: boolean }[]
    >([]),
    [loading, setLoading] = useState(kind === "stock"),
    [failure, setFailure] = useState(""),
    [attempt, setAttempt] = useState(0),
    merchandise = visit.document.lines.filter((l) => l.pid && !l.serviceOnly),
    line =
      merchandise.find((l) => error.startsWith(l.name + ":")) ||
      (new Set(merchandise.map((l) => l.pid)).size === 1
        ? merchandise[0]
        : undefined),
    entity = String(visit.document.h.company_entity_id),
    source = String(visit.document.h.godown),
    requested = line
      ? visit.document.lines
          .filter(
            (l) =>
              l.pid === line.pid &&
              l.unit === line.unit &&
              l.requestedColour === line.requestedColour &&
              l.requestedSize === line.requestedSize,
          )
          .reduce((n, l) => n + number(l.qty), 0)
      : 0,
    places = JSON.stringify(locations),
    tax = saleTax(visit.document);
  useEffect(() => {
    if (kind !== "stock" || !line) return;
    let live = true;
    const controller = new AbortController();
    setLoading(true);
    setFailure("");
    // Source first; bounded alternatives are suggestions only, never allocations.
    const list = (JSON.parse(places) as Place[])
      .sort((a, b) => Number(b.id === source) - Number(a.id === source))
      .slice(0, 8);
    void Promise.all(
      list.map(async (place) => {
        const q = new URLSearchParams({
            entity,
            location: place.id,
            product: line.pid,
          }),
          r = await fetch(`/api/sales/pieces?${q}`, {
            cache: "no-store",
            signal: controller.signal,
          }),
          b = await r.json();
        if (!r.ok) throw Error(b.error || "Could not recheck stock.");
        return {
          place,
          quantity: (b.pieces || [])
            .filter((p: RetailPiece) => pieceMatchesRequested(line, p))
            .reduce((n: number, p: RetailPiece) => n + p.quantity, 0),
          more: Boolean(b.hasMore),
        };
      }),
    )
      .then((next) => {
        if (live) setRows(next);
      })
      .catch((e) => {
        if (live) setFailure(e.message);
      })
      .finally(() => {
        if (live) setLoading(false);
      });
    return () => {
      live = false;
      controller.abort();
    };
  }, [kind, line, entity, source, places, attempt]);
  const here = rows.find((r) => r.place.id === source),
    other = rows.find((r) => r.place.id !== source && r.quantity > 0),
    stockRows = [
      [
        "Requested sale",
        `${requested} ${line?.unit || "pieces"}${line?.variant ? ` · ${line.variant}` : ""}`,
        "Before issue",
      ],
      [
        "Available here now",
        loading
          ? "Checking current stock…"
          : here
            ? `${here.more ? "At least " : ""}${here.quantity} ${line?.unit || "pieces"} · ${location}`
            : "Availability not confirmed",
        here && !here.more
          ? `${Math.max(0, requested - here.quantity)} short`
          : "Recheck exact stock before issue",
      ],
    ],
    taxRows = [
      [
        "Item Master tax field",
        tax.issues.find((i) =>
          /classification|HSN|SAC|rate|band|apparel/i.test(i),
        ) || "Review the saved classification for this transaction",
        "Needs correction",
      ],
      [
        "Place of supply",
        tax.issues.find((i) => /state|supply|pickup|delivery|GSTIN/i.test(i)) ||
          "Review customer and seller details",
        "Needs review",
      ],
      [
        "Invoice document type",
        "Determine for actual transaction",
        "Not assumed",
      ],
    ];
  return (
    <section
      className="sales-v2-task sales-v2-checkout-exception"
      aria-label={
        kind === "tax" ? "Invoice needs details" : "Checkout needs review"
      }
      data-figma-node={kind === "tax" ? "2455:8280" : "2455:8246"}
    >
      <TaskHeader
        title={
          kind === "tax" ? "Invoice needs details" : "Checkout needs review"
        }
        onBack={back}
        backIcon="invoice"
        disabled={busy}
      />
      <div className="sales-v2-exception-scroll">
        <header>
          <strong>
            {kind === "tax"
              ? "Pending validation · no invoice issued"
              : [line?.name, location].filter(Boolean).join(" · ")}
          </strong>
          <small>
            {kind === "tax" ? "Tax data missing" : "Inventory conflict"}
          </small>
        </header>
        {(kind === "tax"
          ? taxRows
          : line
            ? stockRows
            : [
                ["Requested sale", "Review each cart line", "Before issue"],
                [
                  "Available here now",
                  "Recheck each item at its source godown",
                  "Availability not yet confirmed",
                ],
              ]
        ).map(([title, value, note]) => (
          <div className="sales-v2-exception-row" key={title}>
            <strong>{title}</strong>
            <small>{value}</small>
            <span>{note}</span>
          </div>
        ))}
        {kind === "stock" ? (
          <button
            className="sales-v2-exception-other"
            onClick={edit}
            disabled={busy}
          >
            <small>Other godown</small>
            <strong>
              {other
                ? `${other.more ? "At least " : ""}${other.quantity} ${line?.unit || "pieces"} · ${other.place.name} · select ›`
                : "Choose another authorised godown ›"}
            </strong>
          </button>
        ) : null}
        <aside>
          <strong>
            {kind === "tax"
              ? "Do not invent a GST rate"
              : "No hidden reservation"}
          </strong>
          <small>
            {kind === "tax"
              ? "Hold as a draft until business, item tax code and applicable statutory fields are resolved."
              : "Reduce quantity or deliberately change the invoice source godown. Recheck exact stock on confirmation."}
          </small>
        </aside>
        {failure ? (
          <p role="alert">
            {failure}
            <Button disabled={loading} onClick={() => setAttempt((n) => n + 1)}>
              Retry availability
            </Button>
          </p>
        ) : null}
      </div>
      <footer>
        <Button variant="primary" disabled={busy} onClick={edit}>
          {kind === "tax"
            ? "Review item tax details"
            : "Change quantity / godown"}
        </Button>
        <Button disabled={busy} onClick={keepDraft}>
          {kind === "tax" ? "Keep as draft" : "Keep draft"}
        </Button>
      </footer>
    </section>
  );
}
