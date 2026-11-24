/* Fictional HTTP source projection for browser tests only. Filtering happens
 * before the 100-row page; this is not a database or persistence simulator. */
const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");

function fictionalOrderPiecePage(state, url, pool = state.pieces) {
  const q = url.searchParams;
  assert.equal(q.get("pieces"), "1");
  assert.equal(q.get("order"), state.order.id);
  assert.equal(q.get("entity"), state.order.entity);
  const lineId = q.get("line"),
    location = q.get("location"),
    productId = q.get("product"),
    barcode = q.has("barcode") ? q.get("barcode") : null,
    after = q.get("after"),
    line = lineId ? state.order.lines.find((l) => l.id === lineId) : null;
  if (lineId) assert(line, "The requested original SO line must exist");
  if (q.has("orderRevision"))
    assert.equal(Number(q.get("orderRevision")), state.order.revision);
  if (q.has("fulfilmentRevision"))
    assert.equal(Number(q.get("fulfilmentRevision")), state.revision);
  const scoped = pool
    .filter((p) =>
      line
        ? p.allocated_line
          ? p.allocated_line === line.id
          : line.kind === "ready" &&
            p.product_id === line.productId &&
            (!line.colour || p.colour === line.colour) &&
            (!line.size || p.size === line.size)
        : true,
    )
    .filter((p) => !location || p.location_id === location)
    .filter((p) => !productId || p.product_id === productId)
    .filter((p) => barcode === null || p.barcode === barcode)
    .map((p) => ({
      ...p,
      status: state.reservations.some((r) => r.stock_id === p.id)
        ? "reserved"
        : "in_stock",
      serialized: p.serialized === true,
      size: p.size || "",
      unit: p.unit ?? null,
      retailPreset: p.retailPreset ?? null,
    }))
    .sort((a, b) => a.id.localeCompare(b.id));
  const snapshot = createHash("md5")
    .update(
      JSON.stringify({
        orderRevision: state.order.revision,
        fulfilmentRevision: state.revision,
        lineId,
        location,
        productId,
        barcode,
        pieces: scoped,
      }),
    )
    .digest("hex");
  if (q.has("snapshot"))
    assert.equal(
      q.get("snapshot"),
      snapshot,
      "The original page snapshot must be retained",
    );
  const remaining = scoped.filter((p) => !after || p.id > after),
    pieces = remaining.slice(0, 100),
    hasMore = remaining.length > 100;
  return {
    version: 1,
    pieceProjectionVersion: 1,
    orderId: state.order.id,
    entity: state.order.entity,
    orderRevision: state.order.revision,
    fulfilmentRevision: state.revision,
    orderStatus: state.order.status,
    reservationReviewRequired: state.reservationReviewRequired === true,
    lineId,
    location,
    productId,
    barcode,
    snapshot,
    hasMore,
    next: hasMore ? pieces.at(-1).id : null,
    pieces,
  };
}

module.exports = { fictionalOrderPiecePage };
