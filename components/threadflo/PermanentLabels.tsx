"use client";
import { useEffect, useRef, useState } from "react";
import { useWorkspaceBootstrap } from "@/lib/workspace-bootstrap";
import type { PrinterView } from "@/lib/bridge/types";
import { MoreFooter } from "./MoreSurface";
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
  more = false,
  available,
}: {
  product: string;
  entity: string;
  title: string;
  code: string;
  more?: boolean;
  available?: number;
}) {
  const boot = useWorkspaceBootstrap();
  const [printers, setPrinters] = useState<PrinterView[]>([]),
    [printer, setPrinter] = useState(""),
    [printerError, setPrinterError] = useState(""),
    [printersLoading, setPrintersLoading] = useState(false),
    [printerAttempt, setPrinterAttempt] = useState(0);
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
    setPrinting(false);
    operation.current = "";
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
  useEffect(() => {
    if (!printing) return;
    const controller = new AbortController();
    setPrintersLoading(true);
    setPrinterError("");
    void fetch("/api/bridge/printers", {
      cache: "no-store",
      signal: controller.signal,
    })
      .then(async (response) => {
        const body = await response.json();
        if (!response.ok) throw Error(body.error || "Printers unavailable.");
        return body.printers as PrinterView[];
      })
      .then((value) => {
        if (!controller.signal.aborted) {
          const labels = value.filter((row) => row.purpose === "labels");
          setPrinters(labels);
          setPrinter((old) =>
            labels.some((row) => row.id === old) ? old : labels[0]?.id || "",
          );
        }
      })
      .catch((reason) => {
        if (!controller.signal.aborted) setPrinterError(reason.message);
      })
      .finally(() => {
        if (!controller.signal.aborted) setPrintersLoading(false);
      });
    return () => controller.abort();
  }, [printing, printerAttempt]);
  const chosen = rows.filter((row) => selected.includes(row.id)),
    valid =
      chosen.length > 0 &&
      chosen.every(
        (row) => Boolean(row.barcode) && /^[\x20-\x7e]+$/.test(row.barcode),
      ),
    validCopies = Number.isSafeInteger(copies) && copies >= 1 && copies <= 100;
  const location = (row: Barcode) =>
    boot.data?.locations.find((value) => value.id === row.location_id)?.name;
  const description = (row: Barcode) =>
    [location(row), row.status.replaceAll("_", " ")]
      .filter(Boolean)
      .join(" · ");
  const openPrint = () => {
    operation.current = crypto.randomUUID();
    setSelected(
      rows.filter((row) => Boolean(row.barcode)).map((row) => row.id),
    );
    setPrinting(true);
  };
  const printAction = (
    <Button
      variant="primary"
      disabled={loading || Boolean(error) || !rows.length}
      onClick={openPrint}
    >
      Print labels
    </Button>
  );
  return (
    <section className={more ? "more-barcode-directory" : "im-panel"}>
      <header className="more-barcode-heading">
        <h2>Issued barcodes</h2>
        {available !== undefined ? <small>{available} available</small> : null}
      </header>
      {loading ? <p role="status">Loading existing stock identities…</p> : null}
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
            <div className="more-barcode-row" key={row.id}>
              <strong>{row.barcode}</strong>
              <small>
                {description(row)}
                {row.quantity !== 1 ? ` · ${row.quantity} recorded units` : ""}
              </small>
            </div>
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
      {more ? (
        <>
          {rows.length > 0 && <p className="more-caption">Each reprint uses the original piece barcode.</p>}
          <MoreFooter className="more-label-footer">{printAction}</MoreFooter>
        </>
      ) : (
        printAction
      )}
      {printing ? (
        <Sheet title="Print labels" onClose={() => setPrinting(false)}>
          <div className="more-print-labels">
            <div className="more-barcode-heading">
              <strong>{rows.some(row=>row.quantity!==1)?"Select barcode identities":"Select pieces"}</strong>
              <small>{chosen.length} selected</small>
            </div>
            <div className="more-label-choices">
              {rows.map((row) => (
                <label className="more-barcode-choice" key={row.id}>
                  <input
                    type="checkbox"
                    aria-label={row.barcode}
                    checked={selected.includes(row.id)}
                    onChange={(event) => {
                      operation.current = crypto.randomUUID();
                      setSelected((old) =>
                        event.target.checked
                          ? [...old, row.id]
                          : old.filter((id) => id !== row.id),
                      );
                    }}
                  />
                  <span>
                    <strong>{row.barcode}</strong>
                    <small>{description(row)}</small>
                  </span>
                </label>
              ))}
            </div>
            {next !== null ? (
              <Button disabled={loading} onClick={() => setOffset(next)}>
                Load more barcodes
              </Button>
            ) : null}
            <label className="im-field">
              Printer
              <select
                aria-label="Printer"
                value={printer}
                disabled={printersLoading || Boolean(printerError)}
                onChange={(event) => {
                  operation.current = crypto.randomUUID();
                  setPrinter(event.target.value);
                }}
              >
                {!printers.length ? (
                  <option value="">
                    {printersLoading
                      ? "Loading printers…"
                      : "No label printer connected"}
                  </option>
                ) : null}
                {printers.map((row) => (
                  <option value={row.id} key={row.id}>
                    {row.name}
                    {row.online ? "" : " · offline"}
                  </option>
                ))}
              </select>
            </label>
            {printerError ? (
              <p role="alert">
                {printerError}
                <Button onClick={() => setPrinterAttempt((n) => n + 1)}>
                  Retry printers
                </Button>
              </p>
            ) : null}
            {!printersLoading && !printerError && !printers.length ? (
              <a href="/more/settings/bridge">
                Connect a label printer in Threadflo Bridge
              </a>
            ) : null}
            <p className="more-caption">
              Reprints the same barcodes. No new stock is created.
            </p>
            <details className="more-label-copy-options">
              <summary>Copies per piece · {copies}</summary>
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
            </details>
            {!validCopies ? <p role="alert">Choose 1–100 copies.</p> : null}
            <PrintLabelsButton
              key={`${selected.join(":")}:${copies}:${printer}`}
              label={`Send ${chosen.length * (validCopies ? copies : 0)} labels`}
              disabled={
                !valid ||
                !validCopies ||
                !printer ||
                printersLoading ||
                Boolean(printerError)
              }
              request={() =>
                !valid || !validCopies || !printer
                  ? null
                  : {
                      idempotencyKey: `more-labels:${product}:${operation.current}`,
                      title,
                      entityType: "product",
                      entityId: product,
                      templateKind: "product",
                      printerId: printer,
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
                    }
              }
            />
          </div>
        </Sheet>
      ) : null}
    </section>
  );
}
