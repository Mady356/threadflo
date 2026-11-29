"use client";
import dynamic from "next/dynamic";
import { useEffect, useRef, useState } from "react";
import type { Stock } from "@/lib/production/workspace";
import { ApprovedIcon } from "../ApprovedIcon";
import { Button, Sheet, SearchInput, RecordIdentity } from "../ui";

import { ProductionTask } from "./ProductionTask";
const Scanner = dynamic(() => import("@/components/os/ProductCodeScannerDialog").then(module => module.ProductCodeScannerDialog), {ssr:false});

export type TransferStock = { stock: Stock; name: string; code: string };
type Page = {
  stocks: Stock[];
  products: { id: string; title: string; metadata?: Record<string, unknown> }[];
  next: number | null;
};
/** Shared scoped stock-search API. A checkbox always identifies an actual row,
 * never a synthetic piece inferred from a variant's available quantity. */
export function TransferStockPicker({
  entity,
  from,
  product,
  context,
  sourceName,
  matchesGroup,
  initial,
  onDone,
  onClose,
}: {
  entity: string;
  from: string;
  product?: string;
  context: string;
  sourceName: string;
  matchesGroup?: (row: TransferStock) => boolean;
  initial: TransferStock[];
  onDone: (rows: TransferStock[]) => void;
  onClose: () => void;
}) {
  const [query, setQuery] = useState(""),
    [page, setPage] = useState<Page>({ stocks: [], products: [], next: null }),
    [selected, setSelected] = useState(initial),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [attempt, setAttempt] = useState(0);
  const [scanning,setScanning] = useState(false);
  const generation = useRef(0),
    lock = useRef(false);
  async function fetchPage(offset: number, signal?: AbortSignal) {
    const params = new URLSearchParams({
      entity,
      location: from,
      mode: "move",
      scope: "store",
      q: query,
      offset: String(offset),
    });
    if (product) params.set("product", product);
    const response = await fetch(`/api/production/stock/search?${params}`, {
        cache: "no-store",
        signal,
      }),
      body = await response.json();
    if (!response.ok) throw Error(body.error || "Inventory unavailable");
    return body as Page;
  }
  useEffect(() => {
    const controller = new AbortController();
    ++generation.current;
    setBusy(true);
    setError("");
    setPage({ stocks: [], products: [], next: null });
    const timer = setTimeout(() => {
      void fetchPage(0, controller.signal)
        .then((result) => {
          if (!controller.signal.aborted) setPage(result);
        })
        .catch((reason) => {
          if (!controller.signal.aborted) setError(reason.message);
        })
        .finally(() => {
          if (!controller.signal.aborted) setBusy(false);
        });
    }, 200);
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
    // Query and scope reset the result page, not the exact selections.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entity, from, product, query, attempt]);
  async function more() {
    if (lock.current || page.next === null) return;
    const version = generation.current;
    lock.current = true;
    setBusy(true);
    try {
      const result = await fetchPage(page.next);
      if (version === generation.current)
        setPage((old) => ({
          stocks: Array.from(
            new Map(
              [...old.stocks, ...result.stocks].map((row) => [row.id, row]),
            ).values(),
          ),
          products: Array.from(
            new Map(
              [...old.products, ...result.products].map((row) => [row.id, row]),
            ).values(),
          ),
          next: result.next,
        }));
    } catch (reason) {
      setError((reason as Error).message);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  const choices = page.stocks.flatMap(stock => {
    const item = page.products.find(product => product.id === stock.product_id);
    const row = {stock, name:item?.title || stock.sku || "Item", code:String(item?.metadata?.business_product_code || stock.sku || "")};
    return !matchesGroup || matchesGroup(row) ? [row] : [];
  });
  const list = <>
      {error ? (
        <p role="alert">
          {error}
          <Button onClick={() => setAttempt((value) => value + 1)}>
            Retry inventory
          </Button>
        </p>
      ) : null}
      {busy ? <p role="status">Loading inventory…</p> : null}
      {!busy && !error && !choices.length ? (
        <p>No available items at this location.</p>
      ) : null}
      <div className="production-transfer-picker">
        {choices.map(row => {
          const {stock, name, code} = row;
          const checked = selected.some(row => row.stock.id === stock.id);
          return (
            <label key={stock.id}>
              <input
                type="checkbox"
                checked={checked}
                onChange={() =>
                  setSelected((old) =>
                    checked
                      ? old.filter((row) => row.stock.id !== stock.id)
                      : [...old, { stock, name, code }],
                  )
                }
              />
              {matchesGroup ? <>
                <RecordIdentity name={stock.barcode || code} detail={name + " · " + sourceName} />
                <small>1 pc</small>
              </> : <span>
                <strong>{name}</strong>
                <small>{code} · {stock.quantity} {String(stock.metadata?.unit || "pcs")} available</small>
                <small>{stock.barcode || "Quantity / lot tracked"}</small>
              </span>}
            </label>
          );
        })}
      </div>
      {page.next !== null ? (
        <Button disabled={busy} onClick={() => void more()}>
          Load more items
        </Button>
      ) : null}
    </>;
  if (matchesGroup) return (
    <ProductionTask title="Select pieces" node="2941:26924" context={context} className="transfer-exact-picker"
      onBack={onClose} footer={<>
        <Button variant="primary" disabled={Boolean(error) || busy} onClick={() => onDone(selected)}>
          Done · {selected.length} {selected.length === 1 ? "piece" : "pieces"}
        </Button>
        <Button onClick={onClose}>Cancel</Button>
      </>}>
      <SearchInput placeholder="Search or scan barcode" maxLength={200} value={query} onChange={setQuery} onScan={() => setScanning(true)} />
      {list}
      <div className="tf-review-value"><span>Selected</span><span>{selected.length} pcs</span></div>
      <p className="production-caption">Quantity follows the verified individual barcodes.</p>
      {scanning && <Scanner open title="Find transfer piece" onClose={() => setScanning(false)}
        onScanValue={async value => {setQuery(value); setScanning(false); return true;}} />}
    </ProductionTask>
  );
  return <Sheet title="Add transfer item" onClose={onClose}>
    <div className="tf-approved-context-search">
      <ApprovedIcon name="search" />
      <input aria-label="Search available transfer items" placeholder="Search item or barcode" value={query}
        maxLength={200} onChange={event => setQuery(event.target.value)} />
    </div>
    {list}
    <Button variant="primary" disabled={Boolean(error) || busy} onClick={() => onDone(selected)}>Use selected items ({selected.length})</Button>
  </Sheet>;
}
