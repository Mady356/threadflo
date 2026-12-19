"use client";
import { useEffect, useState } from "react";
import { DirectoryRecord } from "@/components/threadflo/ui";
import {
  movementLabels,
  movementQuantity,
  type MovementRow,
} from "@/lib/threadflo/more-stock";

export function VariantMovementPreview({
  product,
  entity,
  variant,
}: {
  product: string;
  entity: string;
  variant: string;
}) {
  const [records, setRecords] = useState<MovementRow[] | null>(null);
  const [error, setError] = useState("");
  const [attempt, retry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setRecords(null);
    setError("");
    void fetch(
      "/api/workspace/stock?" +
        new URLSearchParams({ view: "movements", entity, product }),
      { signal: controller.signal, cache: "no-store" },
    )
      .then(async (response) => {
        const body = await response.json();
        if (!response.ok || !Array.isArray(body.rows))
          throw Error(body.error || "Recorded movements unavailable.");
        if (!controller.signal.aborted) setRecords(body.rows.slice(0, 3));
      })
      .catch((reason) => {
        if (!controller.signal.aborted) setError(reason.message);
      });
    return () => controller.abort();
  }, [entity, product, attempt]);
  if (error)
    return (
      <div role="alert">
        {error}{" "}
        <button onClick={() => retry((value) => value + 1)}>
          Retry movements
        </button>
      </div>
    );
  if (!records)
    return (
      <p role="status" className="more-caption">
        Checking movements…
      </p>
    );
  if (!records.length)
    return <p className="more-caption">No recorded movement yet.</p>;
  return (
    <>
      {records.map((row) => {
        const type =
          movementLabels[row.movement_type] ||
          row.movement_type.replaceAll("_", " ");
        const href = row.href
          ? row.href +
            (row.href.includes("?") ? "&" : "?") +
            "return=" +
            encodeURIComponent("/more/products/" + product)
          : "/more/stock-movements?product=" + product;
        return (
          <DirectoryRecord
            key={row.id}
            name={[row.reference, type].filter(Boolean).join(" · ")}
            detail={[
              movementQuantity(row),
              [row.colour, row.size].filter(Boolean).join(" / ") || variant,
            ]
              .filter(Boolean)
              .join(" · ")}
            href={href}
          />
        );
      })}
    </>
  );
}
