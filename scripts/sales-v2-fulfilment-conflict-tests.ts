import assert from "node:assert/strict";
import { createRequire } from "node:module";
import {
  remainingConflictSelection,
  recheckOriginalConflictStock,
} from "../lib/threadflo/sales-fulfilment-conflict";
const { fulfilmentFixture } = createRequire(import.meta.url)(
  "./fixtures/sales-fulfilment-v2.cjs",
);
const { state } = fulfilmentFixture(),
  original = state.pieces.map((p: any) => ({
    id: p.id,
    lineId:
      p.allocated_line ||
      state.order.lines.find((l: any) => l.productId === p.product_id).id,
    quantity: p.quantity,
    barcode: p.barcode,
    revision: p.revision,
    name: p.name,
    colour: p.colour,
    size: p.size || "",
    unit: p.unit,
    rate: p.retailPreset,
  })),
  snapshot = JSON.stringify(state);
assert.equal(
  Object.keys(remainingConflictSelection(state, original, state.order.revision))
    .length,
  3,
);
const changed = structuredClone(state);
changed.pieces.splice(1, 1);
assert.equal(
  Object.keys(
    remainingConflictSelection(changed, original, state.order.revision),
  ).length,
  2,
);
changed.pieces[0].revision++;
assert.equal(
  Object.keys(
    remainingConflictSelection(changed, original, state.order.revision),
  ).length,
  1,
);
assert.deepEqual(
  remainingConflictSelection(state, original, state.order.revision + 1),
  {},
);
assert.deepEqual(
  remainingConflictSelection(
    { ...state, hasMore: true },
    original,
    state.order.revision,
  ),
  {},
);
assert.deepEqual(
  remainingConflictSelection(
    { ...state, reservationReviewRequired: true },
    original,
    state.order.revision,
  ),
  {},
);
assert.equal(
  JSON.stringify(state),
  snapshot,
  "Conflict review never edits the source order or selected quantities",
);
console.log(
  "PASS conflict projection: current scope, exact source identity/quantity/revision and demand; bounded/stale/reconciliation sources fail closed; no invented new owner/location or source mutation.",
);

async function pagedRecheck() {
  const { fictionalOrderPiecePage } = createRequire(import.meta.url)(
    "./fixtures/sales-order-piece-page.cjs",
  );
  const stock = state.pieces[0],
    line = state.order.lines.find((l: any) => l.productId === stock.product_id);
  const pool = Array.from({ length: 205 }, (_, i) => ({
    ...stock,
    id: `96000000-0000-4000-8000-${String(i).padStart(12, "0")}`,
    barcode: `TF-FIC-CONFLICT-${i}`,
  }));
  const target = pool.at(-1)!,
    old = {
      ...original[0],
      id: target.id,
      barcode: target.barcode,
      lineId: line.id,
    };
  const limited = {
    ...state,
    hasMore: true,
    piecePagingVersion: 1,
    pieces: pool.slice(0, 200),
  };
  const queries: string[] = [];
  const fetcher = (async (url: any) => {
    queries.push(String(url));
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
  const rechecked = await recheckOriginalConflictStock(
    limited,
    [old],
    state.order.revision,
    { fetcher },
  );
  assert.equal(
    rechecked.state.hasMore,
    true,
    "An exact identity proof must not pretend the entire inventory was loaded",
  );
  assert.equal(rechecked.originalStockVerified, true);
  assert.equal(
    Object.keys(
      remainingConflictSelection(
        rechecked.state,
        [old],
        state.order.revision,
        true,
      ),
    ).length,
    1,
  );
  assert.equal(
    queries.length,
    1,
    "Known barcode beyond200 is rechecked by exact server-side filter",
  );
  queries.length = 0;
  const lot = await recheckOriginalConflictStock(
    limited,
    [{ ...old, barcode: null }],
    state.order.revision,
    { fetcher },
  );
  assert.equal(
    queries.length,
    3,
    "Legacy barcode-less identity is checked through snapshot-fenced100/100/5 pages",
  );
  assert(lot.state.pieces.some((p: any) => p.id === old.id));
  await assert.rejects(
    recheckOriginalConflictStock(
      limited,
      [{ ...old, barcode: null }],
      state.order.revision,
      {
        fetcher: (async (url: any) => {
          const q = new URL(String(url), "http://localhost"),
            p = fictionalOrderPiecePage(state, q, pool);
          if (q.searchParams.has("after")) p.snapshot = "f".repeat(32);
          return new Response(JSON.stringify(p), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        }) as typeof fetch,
      },
    ),
    /could not be verified/,
  );
  const absent = await recheckOriginalConflictStock(
    limited,
    [old],
    state.order.revision,
    {
      fetcher: (async (url: any) =>
        new Response(
          JSON.stringify(
            fictionalOrderPiecePage(
              state,
              new URL(String(url), "http://localhost"),
              [],
            ),
          ),
          { status: 200, headers: { "Content-Type": "application/json" } },
        )) as typeof fetch,
    },
  );
  assert.deepEqual(
    remainingConflictSelection(absent.state, [old], state.order.revision, true),
    {},
  );
  assert.equal(JSON.stringify(state), snapshot);
  console.log(
    "PASS larger-pool conflict recheck: original identity beyond200, exact barcode scope, snapshot-fenced barcode-less fallback, current absence/stale-page rejection; no read-side source mutation or false complete-pool claim.",
  );
}
pagedRecheck().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
