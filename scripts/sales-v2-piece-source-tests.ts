import assert from "node:assert/strict";
import { createRequire } from "node:module";
import {
  loadSalePieces,
  loadSelectedSalePiece,
} from "../lib/threadflo/sales-piece-source";
import {
  stagePiece,
  saleableForOrderLine,
} from "../lib/threadflo/retail-workflow";
import type { VoucherLine } from "../lib/threadflo/voucher-config";
const { fulfilmentFixture } = createRequire(import.meta.url)(
  "./fixtures/sales-fulfilment-v2.cjs",
);
const { fictionalOrderPiecePage } = createRequire(import.meta.url)(
  "./fixtures/sales-order-piece-page.cjs",
);
async function main() {
  const { state } = fulfilmentFixture("held"),
    p = state.pieces[0],
    demand = state.order.lines.find((l: any) => l.productId === p.product_id),
    line: VoucherLine = {
      id: "fictional-line",
      pid: p.product_id,
      name: p.name,
      code: p.code,
      qty: 1,
      unit: "pcs",
      rate: 1000,
      sourceSalesOrderId: state.order.id,
      sourceSalesOrderLineId: demand.id,
      sourceSalesOrderRevision: state.order.revision,
      priceBinding: "catalogue",
      priceOverridden: true,
    };
  let query = "";
  const fetcher = (async (url: any) => {
    query = String(url);
    const q = new URL(query, "http://localhost").searchParams;
    const page = {
      version: 1,
      pieceProjectionVersion: 1,
      orderId: state.order.id,
      entity: state.order.entity,
      orderRevision: state.order.revision,
      fulfilmentRevision: state.revision,
      orderStatus: state.order.status,
      reservationReviewRequired: false,
      lineId: q.get("line"),
      location: q.get("location"),
      productId: q.get("product"),
      barcode: q.get("barcode"),
      snapshot: "a".repeat(32),
      hasMore: false,
      next: null,
      pieces: state.pieces
        .filter(
          (row: any) =>
            row.location_id === q.get("location") &&
            row.product_id === q.get("product") &&
            (!q.has("barcode") || row.barcode === q.get("barcode")),
        )
        .sort((a: any, b: any) => a.id.localeCompare(b.id))
        .map((row: any) => ({
          ...row,
          status: "reserved",
          serialized: row.serialized === true,
          size: row.size || "",
          unit: row.unit || null,
          retailPreset: row.retailPreset ?? null,
        })),
    };
    return new Response(JSON.stringify(page), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  }) as typeof fetch;
  p.serialized = true;
  const result = await loadSalePieces(line, state.order.entity, p.location_id, {
    fetcher,
  });
  assert(
    query.startsWith("/api/sales/fulfilment?"),
    "Read this order's own holds, not unrelated free stock",
  );
  assert(result.pieces.some((x) => x.id === p.id));
  assert.equal(result.pieces.find((x) => x.id === p.id)!.serialized, true);
  const staged = stagePiece(
    line,
    result.pieces.find((x) => x.id === p.id)!,
    [],
  );
  assert.equal(staged.rate, 1000);
  assert.equal(staged.sourceSalesOrderId, state.order.id);
  assert.equal(staged.sourceSalesOrderLineId, demand.id);
  const lot = {
    ...result.pieces.find((x) => x.id === p.id)!,
    serialized: false,
    quantity: 2,
  };
  assert.throws(
    () => stagePiece({ ...line, qty: 3 }, lot, []),
    /less stock/,
    "Source-aware scanner cannot accept a smaller aggregate lot",
  );
  const alreadySelected = {
    ...line,
    id: "other-line",
    qty: 2,
    stockId: lot.id,
  };
  assert.throws(
    () => stagePiece(line, lot, [alreadySelected]),
    /less stock/,
    "Scanning cannot overallocate another cart line's lot",
  );
  assert.equal(
    stagePiece(line, { ...lot, quantity: 3 }, [alreadySelected]).qty,
    1,
    "Exact remaining lot balance can be explicitly selected",
  );
  assert.deepEqual(
    (
      await loadSalePieces(line, state.order.entity, p.location_id, {
        fetcher,
        barcode: "FIC-NOT-IN-THIS-ORDER",
      })
    ).pieces,
    [],
  );
  await assert.rejects(
    loadSalePieces(
      { ...line, sourceSalesOrderRevision: 99 },
      state.order.entity,
      p.location_id,
      { fetcher },
    ),
    /could not be verified/,
  );
  await assert.rejects(
    loadSalePieces(line, "different-entity", p.location_id, { fetcher }),
    /could not be verified/,
  );
  const pool = Array.from({ length: 205 }, (_, i) => ({
    ...p,
    id: `95000000-0000-4000-8000-${String(i).padStart(12, "0")}`,
    barcode: `FIC-RESUME-${i}`,
  }));
  const target = pool.at(-1)!,
    calls: string[] = [],
    retained = { ...line, stockId: target.id, stockBarcode: target.barcode };
  const pagedFetcher = (async (url: any) => {
    calls.push(String(url));
    return new Response(
      JSON.stringify(
        fictionalOrderPiecePage(
          state,
          new URL(String(url), "http://localhost"),
          pool,
        ),
      ),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
  }) as typeof fetch;
  assert.equal(
    (
      await loadSelectedSalePiece(retained, state.order.entity, p.location_id, {
        fetcher: pagedFetcher,
      })
    )?.id,
    target.id,
  );
  assert.equal(
    calls.length,
    1,
    "A retained barcode beyond200 is queried exactly, not deemed missing in the first page",
  );
  assert.equal(
    new URL(calls[0], "http://localhost").searchParams.get("barcode"),
    target.barcode,
  );
  calls.length = 0;
  assert.equal(
    (
      await loadSelectedSalePiece(
        { ...retained, stockBarcode: undefined },
        state.order.entity,
        p.location_id,
        { fetcher: pagedFetcher },
      )
    )?.id,
    target.id,
  );
  assert.equal(
    calls.length,
    3,
    "A legacy barcode-less SO lot is checked through all snapshot-fenced100/100/5 pages",
  );
  const originalRetained = JSON.stringify(retained);
  await assert.rejects(
    loadSelectedSalePiece(
      { ...retained, stockBarcode: undefined },
      state.order.entity,
      p.location_id,
      {
        fetcher: (async (url: any) => {
          const q = new URL(String(url), "http://localhost"),
            page = fictionalOrderPiecePage(state, q, pool);
          if (q.searchParams.has("after")) page.snapshot = "f".repeat(32);
          return new Response(JSON.stringify(page), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        }) as typeof fetch,
      },
    ),
    /could not be verified/,
  );
  assert.equal(
    JSON.stringify(retained),
    originalRetained,
    "Unavailable/stale resume checks never rewrite the retained exact selection",
  );
  const custody = {
    quantity: 1,
    status: "reserved",
    metadata: {
      salesOrder: state.order.id,
      salesOrderLine: demand.id,
      salesVisit: "original-si",
      salesLine: "original-si-line",
    },
  };
  assert.equal(
    saleableForOrderLine(custody, line),
    false,
    "SI custody is never new saleable stock",
  );
  delete (custody.metadata as any).salesVisit;
  delete (custody.metadata as any).salesLine;
  assert.equal(
    saleableForOrderLine(custody, line),
    true,
    "Actual unissued same-order reservation remains usable",
  );
  console.log(
    "PASS source-aware exact picker: original SO scope/revision and current location, own holds remain visible, scanned foreign barcode excluded, negotiated rate/source identity preserved, SI custody never saleable, physical identity read rather than guessed.",
  );
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
