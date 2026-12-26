"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import type { ReactNode } from "react";
import type { CatalogueContext } from "@/lib/item-master-contract";
import type { PassportStock } from "@/lib/passport/shared";
import {
  movementLabels,
  movementPlace,
  movementQuantity,
  type MovementRow,
} from "@/lib/threadflo/more-stock";
import { Button } from "@/components/threadflo/ui";

type VariantStock = Record<string, Pick<PassportStock, "locations" | "custody">>;

export function MoreItemStock({
  data,
  entity,
  stock,
  error,
  onRetry,
  identity,
  variants,
  fromFamily,
}: {
  data: CatalogueContext;
  entity: string;
  stock: PassportStock | null;
  error: string;
  onRetry: () => void;
  identity: ReactNode;
  variants: CatalogueContext["variants"];
  fromFamily: boolean;
}) {
  const variant = Boolean(data.parentId),
    productIds =
      variant || !variants.length ? [data.id] : variants.map((row) => row.id),
    key = productIds.slice().sort().join(",");
  const [familyStock, setFamilyStock] = useState<VariantStock>({});
  const [recent, setRecent] = useState<MovementRow[]>([]),
    [historyError, setHistoryError] = useState(""),
    [loading, setLoading] = useState(true),
    [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setHistoryError("");
    setRecent([]);
    setFamilyStock({});
    const ids = key.split(",");
    let cursor = 0;
    const records: MovementRow[] = [];
    const summaries: VariantStock = {};
    async function load() {
      while (cursor < ids.length) {
        const product = ids[cursor++];
        const response = await fetch(
          `/api/workspace/stock?${new URLSearchParams({ view: "movements", entity, product })}`,
          { signal: controller.signal, cache: "no-store" },
        );
        const body = await response.json();
        if (!response.ok)
          throw Error(body.error || "Recorded movements unavailable.");
        records.push(...body.rows);
        if (!variant) {
          const response = await fetch(
            `/api/products/${product}/passport?view=stock`,
            { signal: controller.signal, cache: "no-store" },
          );
          const summary = await response.json();
          if (!response.ok)
            throw Error(summary.error || "Worker custody unavailable.");
          summaries[product] = summary;
        }
      }
    }
    // The branch is supplied by the owning passport; each read retains the
    // existing exact-product and branch authorization checks.
    void Promise.all(
      Array.from({ length: Math.min(4, ids.length) }, () => load()),
    )
      .then(() => {
        if (!controller.signal.aborted) {
          setFamilyStock(summaries);
          setRecent(
            records
              .sort(
                (a, b) =>
                  b.created_at.localeCompare(a.created_at) ||
                  b.id.localeCompare(a.id),
              )
              .slice(0, 3),
          );
        }
      })
      .catch((reason) => {
        if (!controller.signal.aborted) setHistoryError(reason.message);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [key, entity, variant, attempt]);
  const available = stock?.locations.reduce(
      (total, row) => total + row.available,
      0,
    ),
    unit = data.unit || "units",
    custody = variant
      ? (stock?.custody || []).map(row => ({ ...row, variantLabel: "" }))
      : variants.flatMap(product => (familyStock[product.id]?.custody || []).map(row => ({
          ...row, variantLabel: [product.colour, product.size].filter(Boolean).join(" / ") || product.title,
        })));
  const colourwayTotal = variants.some(row => row.available === undefined)
    ? undefined
    : variants.reduce((total, row) => total + Number(row.available || 0), 0);
  const selected = data.variants.find(row => row.id === data.id);
  const variantName = [selected?.colour, selected?.size].filter(Boolean).join(" / ") || selected?.title || data.code;
  return (
    <>
      {identity}
      {error ? (
        <p role="alert">
          Stock unavailable, not zero. {error}
          <Button onClick={onRetry}>Retry stock</Button>
        </p>
      ) : !stock ? (
        <p role="status">Loading stock…</p>
      ) : (
        <>
          {variant || !variants.length ? (
            <>
              {(!fromFamily || custody.length > 0) && <div className="more-stock-total">
                <strong>
                  {available} {unit === "pcs" ? "pieces" : unit} available
                </strong>
                <small>
                  At your locations ·{" "}
                  {variantName}
                </small>
              </div>}
              <h3 className="more-caption more-section-label">By location</h3>
              {stock.locations.map((location) => (
                <Link
                  className="more-stock-fact"
                  key={location.id}
                  href={`/more/locations?location=${encodeURIComponent(location.id)}`}
                >
                  <span>{location.name}</span>
                  <strong>
                    {location.available} {unit}
                  </strong>
                  <span aria-hidden="true">›</span>
                </Link>
              ))}
            </>
          ) : (
            <>
              {/* The design total is the sum of its colourways, read from the
                  same per-colourway rows listed below and sold in Sales. */}
              <div className="more-stock-total" data-testid="design-stock-total">
                <strong>
                  {colourwayTotal === undefined
                    ? "Stock unavailable"
                    : `${colourwayTotal} ${unit === "pcs" ? "pieces" : unit} available`}
                </strong>
                <small>Sum of {variants.length} {variants.length === 1 ? "variant" : "variants"}</small>
              </div>
              <h3 className="more-caption more-section-label">By variant</h3>
              {variants.map((row) => (
                <Link
                  className="more-menu-row"
                  key={row.id}
                  href={`/more/products/${row.id}?section=stock&return=${encodeURIComponent(`/more/products/${data.id}?section=stock`)}`}
                >
                  <span>
                    <strong>
                      {[row.colour, row.size].filter(Boolean).join(" / ") ||
                        row.title}
                    </strong>
                    <small>{[row.code || "Code not set", ...(familyStock[row.id]?.locations || []).filter(location => location.available > 0).map(location => location.name)].join(" · ")}</small>
                  </span>
                  <span className="more-stock-count">
                    {row.available === undefined
                      ? "Unavailable"
                      : `${row.available} ${row.unit || unit}`}
                  </span>
                  <span aria-hidden="true">›</span>
                </Link>
              ))}
              {available ? (
                <div className="more-stock-fact" data-testid="design-unassigned-stock">
                  <span>
                    Not assigned to a variant
                    <small>Recorded on the design without a matching colour · Review before selling</small>
                  </span>
                  <strong>
                    {available} {unit}
                  </strong>
                </div>
              ) : null}
            </>
          )}
          {custody.length ? (
            <>
              <h3 className="more-caption more-section-label">
                With job workers
              </h3>
              {custody.map((row, index) => (
                <div className="more-stock-fact" key={index}>
                  <span>
                    {row.location}
                    <small>{row.variantLabel || "Work issued"} · with the karigar, not for sale</small>
                  </span>
                  <strong>
                    {row.quantity} {row.unit}
                  </strong>
                  {row.jobId ? (
                    <Link href={`/production?job=${row.jobId}`}>
                      Original job ›
                    </Link>
                  ) : null}
                </div>
              ))}
            </>
          ) : null}
        </>
      )}
      <div className="more-section-heading">
        <h3>Recent movements</h3>
        <Link
          href={`/more/stock-movements?${new URLSearchParams({ [variant || !variants.length ? "product" : "family"]: data.id, return: `/more/products/${data.id}?section=stock` })}`}
        >
          View all ›
        </Link>
      </div>
      {loading ? <p role="status">Loading recent movements…</p> : null}
      {historyError ? (
        <p role="alert">
          {historyError}
          <Button onClick={() => setAttempt((value) => value + 1)}>
            Retry movements
          </Button>
        </p>
      ) : (
        recent.map((row) => (
          <Link
            className="more-menu-row"
            key={row.id}
            href={
              row.href
                ? `${row.href}${row.href.includes("?") ? "&" : "?"}return=${encodeURIComponent(`/more/products/${data.id}?section=stock`)}`
                : `/more/stock-movements?product=${row.product_id}`
            }
          >
            <span>
              <strong>
                {row.reference ? `${row.reference} · ` : ""}
                {movementLabels[row.movement_type] ||
                  row.movement_type.replaceAll("_", " ")}
              </strong>
              <small>
                {movementQuantity(row)} · {variant ? movementPlace(row) : [row.colour, row.size].filter(Boolean).join(" / ") || movementPlace(row)} ·{" "}
                {new Date(row.created_at).toLocaleDateString("en-IN", {
                  day: "numeric",
                  month: "short",
                })}
              </small>
            </span>
            <span aria-hidden="true">›</span>
          </Link>
        ))
      )}
      {!loading && !historyError && !recent.length ? (
        <p className="more-caption">
          No recorded movements for these catalogue identities.
        </p>
      ) : null}
      {variant ? (
        <Link
          className="more-text-action"
          href={`/more/products/${data.id}/journey`}
        >
          Stock journey ›
        </Link>
      ) : null}
    </>
  );
}
