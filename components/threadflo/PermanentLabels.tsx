"use client";
import { useEffect, useRef, useState } from "react";
import { Code128Svg } from "@/components/os/ProductPassportLabel";
import { PrintLabelsButton } from "@/components/bridge/PrintLabelsButton";
import { Button, Sheet } from "./ui";
type Barcode = {
  id: string;
  barcode: string;
  quantity: number;
  status: string;
  location_id: string;
};
export function PermanentLabels({
  product,
  entity,
  title,
  code,
}: {
  product: string;
  entity: string;
  title: string;
  code: string;
}) {
  const [rows, setRows] = useState<Barcode[]>([]),
    [offset, setOffset] = useState(0),
    [next, setNext] = useState<number | null>(null),
    [selected, setSelected] = useState<string[]>([]),
    [loading, setLoading] = useState(true),
    [error, setError] = useState(""),
    [attempt, setAttempt] = useState(0),
    [printing, setPrinting] = useState(false),
    [copies, setCopies] = useState(1),
    operation = useRef("");
  useEffect(() => {
    const controller = new AbortController();
    setRows([]);
    setSelected([]);
    setOffset(0);
    setNext(null);
    return () => controller.abort();
  }, [product, entity]);
  useEffect(() => {
    if (!entity) return;
    const controller = new AbortController();
    setLoading(true);
    setError("");
    void fetch(
      `/api/workspace/stock?${new URLSearchParams({ view: "barcodes", product, entity, offset: String(offset) })}`,
      { cache: "no-store", signal: controller.signal },
    )
      .then(async (response) => {
        const body = await response.json();
        if (!response.ok)
          throw Error(body.error || "Issued barcodes unavailable.");
        if (!controller.signal.aborted) {
          setRows((old) =>
            offset
              ? [
                  ...old,
                  ...body.rows.filter(
                    (row: Barcode) => !old.some((prior) => prior.id === row.id),
                  ),
                ]
              : body.rows,
          );
          setNext(body.next ?? null);
        }
      })
      .catch((reason) => {
        if (!controller.signal.aborted) setError(reason.message);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [product, entity, offset, attempt]);
  const chosen = rows.filter((row) => selected.includes(row.id)),
    valid =
      chosen.length > 0 &&
      chosen.every(
        (row) => Boolean(row.barcode) && /^[\x20-\x7e]+$/.test(row.barcode),
      );
  return (
    <section className="im-panel">
      <header>
        <h2>Issued barcodes</h2>
      </header>
      <div className="im-panel-body">
        {loading ? (
          <p role="status">Loading existing stock identities…</p>
        ) : null}
        {error ? (
          <p role="alert">
            {error}
            <Button onClick={() => setAttempt((n) => n + 1)}>
              Retry barcodes
            </Button>
          </p>
        ) : null}
        {!error
          ? rows.map((row) => (
              <label className="more-barcode-choice" key={row.id}>
                <input
                  type="checkbox"
                  aria-label={row.barcode}
                  checked={selected.includes(row.id)}
                  onChange={(event) =>
                    setSelected((old) =>
                      event.target.checked
                        ? [...old, row.id]
                        : old.filter((id) => id !== row.id),
                    )
                  }
                />
                <span>
                  <strong>{row.barcode}</strong>
                  <small>
                    {row.quantity} recorded units ·{" "}
                    {row.status.replaceAll("_", " ")}
                  </small>
                </span>
              </label>
            ))
          : null}
        {!loading && !error && !rows.length ? (
          <p>No permanent barcodes have been issued for this item.</p>
        ) : null}
        {next !== null ? (
          <Button disabled={loading} onClick={() => setOffset(next)}>
            Load more barcodes
          </Button>
        ) : null}
        <p className="im-muted">
          Select existing stock identities to print labels. Printing does not
          create pieces, barcodes or inventory.
        </p>
        <Button
          disabled={!valid || Boolean(error)}
          onClick={() => {
            operation.current = crypto.randomUUID();
            setPrinting(true);
          }}
        >
          Print selected labels{selected.length ? ` (${selected.length})` : ""}
        </Button>
      </div>
      {printing ? (
        <Sheet title="Print selected labels" onClose={() => setPrinting(false)}>
          {chosen.map((row) => (
            <div className="im-label" key={row.id}>
              <strong>{title}</strong>
              <Code128Svg value={row.barcode} />
              <small>{row.barcode}</small>
            </div>
          ))}
          <label className="im-field">
            Copies per selected identity
            <input
              type="number"
              min={1}
              max={100}
              value={copies}
              onChange={(event) => {
                operation.current = crypto.randomUUID();
                setCopies(Number(event.target.value));
              }}
            />
          </label>
          {Number.isSafeInteger(copies) && copies >= 1 && copies <= 100 ? (
            <PrintLabelsButton
              request={() => ({
                idempotencyKey: `more-labels:${product}:${operation.current}`,
                title,
                entityType: "product",
                entityId: product,
                templateKind: "product",
                labels: chosen.map((row) => ({
                  copies,
                  fields: {
                    barcode: row.barcode,
                    sku: code,
                    item_name: title,
                    product_id: product,
                    inventory_unit_id: row.id,
                  },
                })),
              })}
            />
          ) : (
            <p role="alert">Choose 1–100 copies.</p>
          )}
        </Sheet>
      ) : null}
    </section>
  );
}
