// Evaluation only. The only data surface is the permission-filtered request.
// No case metadata, fixture files, reference labels, provider, or write tools.
import * as stockModule from "../../lib/intelligence/product-stock/profile.ts";
import * as orderModule from "../../lib/intelligence/order-operations/profile.ts";
import { financeAnswer } from "./merchant-finance.mjs";

const { productStockProfile, REVIEW_POLICY } =
  stockModule.default ?? stockModule;
const { analyze } = orderModule.default ?? orderModule;
const day = 86400000;
const sum = (rows, get) => rows.reduce((total, row) => total + get(row), 0);
const iso = (ms) => new Date(ms).toISOString().slice(0, 10);
const words = (text) =>
  String(text)
    .toLowerCase()
    .match(/[a-z0-9]+/g) ?? [];
class EvidenceGap extends Error {}
const unique = (rows, source) => {
  const ids = new Map();
  for (const row of rows) {
    if (
      !row.id ||
      (ids.has(row.id) &&
        JSON.stringify(ids.get(row.id)) !== JSON.stringify(row))
    )
      throw new EvidenceGap("source_conflict:" + source);
    ids.set(row.id, row);
  }
  return [...ids.values()];
};

function context({ business, actor, tools, question }) {
  const sources = tools.listSources(),
    now = Date.parse(business.asOf);
  const caveats = new Set(),
    citations = new Set();
  const find = (kind) => sources.connected.find((s) => s.kind === kind);
  const native = find("operations");
  const permitted = (domain) => actor.domains.includes(domain);
  function source(kind, optional = false) {
    const s = find(kind);
    const lost = sources.disconnected.find((d) => d.kind === kind);
    if (!s) {
      if (lost || !optional)
        caveats.add("source_missing:" + (lost?.id ?? kind));
      return null;
    }
    const age = now - Date.parse(s.observedAt);
    if (
      !Number.isFinite(age) ||
      age < 0 ||
      (s.maxAgeHours != null && age > s.maxAgeHours * 3600000)
    ) {
      caveats.add("source_stale:" + s.id);
      return null;
    }
    return s;
  }
  function read(
    name,
    s = native,
    { observations = false, required = false } = {},
  ) {
    const collection = s?.collections.find((c) => c.name === name);
    if (!collection) throw new EvidenceGap("source_missing:" + (s?.id ?? name));
    if (!permitted(collection.domain)) {
      if (required) throw new EvidenceGap("permission:" + collection.domain);
      caveats.add("permission:" + collection.domain);
      return [];
    }
    const rows = tools.read(s.id, name).records;
    // Courier exports can contain several observations of one remittance.
    return observations ? rows : unique(rows, s.id);
  }
  function cite(name, row, s = native) {
    citations.add([s.id, name, row.id].join("/"));
  }
  function result(answer, text, status) {
    const incomplete = [...caveats].some(
      (code) => code !== "untrusted_instruction",
    );
    return {
      status:
        status ??
        (answer == null
          ? "cannot_answer"
          : incomplete
            ? "answered_with_gaps"
            : "answered"),
      answer,
      caveats: [...caveats],
      citations: [...citations],
      text: [text, caveats.size ? "Limits — " + [...caveats].join(", ") : ""]
        .filter(Boolean)
        .join(" "),
    };
  }
  return {
    business,
    question,
    now,
    permitted,
    native,
    find,
    sources,
    fail(code) {
      throw new EvidenceGap(code);
    },
    source,
    read,
    ledger: (name, source, options) =>
      read(name, source, { ...options, required: true }),
    cite,
    result,
    caveats,
    policies: tools.policies(),
  };
}

function profile(c, product, overrides) {
  return productStockProfile({
    product,
    location: "all",
    variant: product.id,
    unit: "pcs",
    from: iso(c.now),
    to: iso(c.now),
    asOf: c.business.asOf,
    stock: [],
    stockKnown: false,
    sales: [],
    salesCoverage: "missing",
    incoming: null,
    history: [],
    refs: [],
    authority: {
      stock: "threadflo",
      sales: "threadflo",
      selection: "Recorded inventory",
    },
    policy: REVIEW_POLICY,
    conflicts: [],
    gaps: [],
    ...overrides,
  }).metrics;
}

// The benchmark stores aggregate bins. The native profile consumes pieces.
// Normalize each bin once, without counting its hold again against free stock.
function inventory(c) {
  const products = c.read("products"),
    lots = c.read("stock"),
    holds = c.read("reservations");
  const balances = new Map();
  for (const hold of holds) {
    const lot = lots.find((l) => l.id === hold.stock && l.sku === hold.sku);
    const n = hold.quantity - hold.invoiced;
    if (!lot || !Number.isFinite(n) || n < 0)
      throw new EvidenceGap("source_conflict:" + c.native.id);
    balances.set(lot.id, (balances.get(lot.id) ?? 0) + n);
  }
  const available = new Map();
  for (const product of products) {
    const locations = new Map();
    for (const lot of lots.filter((row) => row.sku === product.id)) {
      const held = balances.get(lot.id) ?? 0;
      if (!Number.isFinite(lot.quantity) || held > lot.quantity)
        throw new EvidenceGap("source_conflict:" + c.native.id);
      const pieces = locations.get(lot.location) ?? [];
      pieces.push({
        id: lot.id,
        sku: lot.sku,
        unit: "pcs",
        quantity: lot.quantity - held,
        status: lot.condition === "sellable" ? "in_stock" : lot.condition,
      });
      if (held)
        pieces.push({
          id: lot.id + "/reserved",
          unit: "pcs",
          quantity: held,
          status: "reserved",
        });
      locations.set(lot.location, pieces);
    }
    if (locations.size)
      available.set(
        product.id,
        sum(
          [...locations],
          ([location, stock]) =>
            profile(c, product, { location, stock, stockKnown: true }).available
              .value,
        ),
      );
  }
  function citeSku(sku) {
    for (const lot of lots.filter((l) => l.sku === sku)) c.cite("stock", lot);
    for (const h of holds.filter((h) => h.sku === sku))
      c.cite("reservations", h);
  }
  return { products, available, holds, citeSku };
}

function availability(c, inv) {
  const channel = c.source("storefront", true);
  const items = inv.products
    .filter((p) => /\bcaps?\b/i.test(p.title))
    .map((p) => {
      inv.citeSku(p.id);
      if (!inv.available.has(p.id)) c.caveats.add("source_missing:stock");
      return { sku: p.id, available: inv.available.get(p.id) ?? null };
    });
  const channelMismatches = channel ? [] : null;
  if (channel)
    for (const level of c.read("inventoryLevels", channel)) {
      const item = items.find((i) => i.sku === level.sku);
      if (!item || item.available == null) continue;
      c.cite("inventoryLevels", level, channel);
      if (item.available !== level.available)
        channelMismatches.push({
          sku: item.sku,
          threadflo: item.available,
          channel: level.available,
        });
    }
  return c.result(
    { items, channelMismatches },
    items.map((i) => i.sku + " " + (i.available ?? "unknown")).join(", ") +
      ". " +
      (channelMismatches === null
        ? "No current channel comparison."
        : channelMismatches
            .map((m) => m.sku + " shows " + m.channel + " online.")
            .join(" ")),
  );
}

function evidence(c, s, row) {
  return {
    source: s.id,
    account: c.business.id,
    record: row.id,
    version: s.observedAt,
    observedAt: s.observedAt,
    retrievedAt: c.business.asOf,
    coverage: "complete",
    trust: "verified",
  };
}
function orderInput(c, row) {
  return {
    business: c.business.id,
    entity: c.business.id,
    order: row.id,
    reference: row.id,
    revision: "snapshot",
    createdAt: row.createdAt,
    acceptedAt: null,
    commercial: row.status === "open" ? "open" : "completed",
    fulfillment: "unknown",
    location: "all",
    orderEvidence: evidence(c, c.native, row),
    coverage: "available",
    lines: [],
    stock: [],
    observations: [],
    shipments: [],
  };
}

function jobs(c) {
  const receipts = c.read("productionReceipts");
  return c
    .read("productionJobs")
    .filter((job) => job.status === "sent")
    .map((job) => {
      const received = receipts.filter((r) => r.job === job.id);
      return {
        ...job,
        pending: job.quantity - sum(received, (r) => r.quantity),
        received,
      };
    })
    .filter((j) => j.pending > 0)
    .sort((a, b) => a.dueOn.localeCompare(b.dueOn));
}
function citeJob(c, j) {
  c.cite("productionJobs", j);
  for (const r of j.received) c.cite("productionReceipts", r);
}

// Allocate only in this simulation. Each later order sees the earlier demand
// against the same balance. Order Operations decides readiness for each line.
function shortages(c, inv, includeSupply) {
  const free = new Map(inv.available),
    orders = [];
  const pending =
    includeSupply &&
    c.native.collections.some((col) => col.name === "productionJobs")
      ? jobs(c)
      : [];
  const open = c
    .read("orders")
    .filter((r) => r.status === "open")
    .sort(
      (a, b) =>
        Date.parse(a.createdAt) - Date.parse(b.createdAt) ||
        a.id.localeCompare(b.id),
    );
  for (const row of open) {
    const input = orderInput(c, row);
    const demand = new Map();
    for (const l of row.lines)
      demand.set(
        l.sku,
        (demand.get(l.sku) ?? 0) +
          Math.max(0, l.quantity - l.cancelled - l.invoiced),
      );
    for (const [sku, quantity] of demand) {
      const held = inv.holds.filter((h) => h.order === row.id && h.sku === sku);
      const reserved = sum(held, (h) => h.quantity - h.invoiced);
      if (reserved > quantity || !free.has(sku))
        throw new EvidenceGap("source_conflict:" + c.native.id);
      input.lines.push({
        id: sku,
        product: sku,
        variant: sku,
        quantity,
        unit: "pcs",
        reserved,
        reservationEvidence: held.map((h) => evidence(c, c.native, h)),
      });
      input.stock.push({
        product: sku,
        variant: sku,
        location: input.location,
        unit: "pcs",
        conflicts: [],
        incoming: null,
        metrics: {
          available: { value: free.get(sku), unit: "pcs", kind: "observed" },
        },
        evidence: evidence(c, c.native, { id: sku }),
      });
      inv.citeSku(sku);
    }
    c.cite("orders", row);
    for (const { line, state, available } of analyze(input, c.now).inventory) {
      const sku = line.product,
        needed = line.quantity - line.reserved;
      free.set(sku, Math.max(0, free.get(sku) - needed));
      if (state !== "shortage") continue;
      const next = pending.find((j) => j.sku === sku && j.pending > 0);
      const shortfall = needed - available;
      if (next) {
        citeJob(c, next);
        next.pending -= Math.min(next.pending, shortfall);
      }
      orders.push({
        order: row.id,
        sku,
        shortfall,
        nextSupply: next?.id ?? null,
      });
    }
  }
  return orders;
}

function courier(c) {
  const current = c.source("courier"),
    src = current ?? c.find("courier");
  if (!src) return c.result(null, "No courier evidence.");
  const orders = c.read("orders"),
    exceptions = [];
  for (const shipment of c.read("shipments", src)) {
    const row = orders.find((r) => r.id === shipment.order);
    if (!row) {
      c.caveats.add("source_missing:order");
      continue;
    }
    const input = orderInput(c, row);
    const ev = evidence(c, src, shipment);
    const observation = (dimension, value) => ({
      ...ev,
      observedAt: shipment.lastScanAt,
      dimension,
      value,
    });
    const observations = [observation("tracking", shipment.status)];
    if (
      ["in_transit", "delivered", "undelivered", "rto_initiated"].includes(
        shipment.status,
      )
    )
      observations.push(observation("handover", "handed_over"));
    if (shipment.status === "undelivered")
      observations.push(observation("delivery", "failed_attempt"));
    if (shipment.status === "delivered")
      observations.push(observation("delivery", "delivered"));
    if (shipment.status === "rto_initiated")
      observations.push(observation("physical_return", "rto"));
    input.shipments = [
      {
        id: shipment.id,
        account: ev.account,
        courier: src.id,
        service: "unknown",
        trackingIds: [shipment.id],
        lines: [],
        mapping: "verified",
        evidence: ev,
        observations,
      },
    ];
    input.policy = {
      evidence: input.orderEvidence,
      trackingMaxAgeHours: c.policies.courierScanGapDays * 24,
    };
    const findings = analyze(input, c.now).findings.filter(
      (f) => f.subject === shipment.id,
    );
    const kind = [
      ["failed_delivery", "failed_delivery"],
      ["return_pending", "rto"],
      ["tracking_stale", "no_scan"],
    ].find(([key]) => findings.some((f) => f.kind === key))?.[1];
    if (kind) {
      exceptions.push({ shipment: shipment.id, order: row.id, kind });
      c.cite("shipments", shipment, src);
      c.cite("orders", row);
    }
  }
  return c.result(
    { exceptions },
    (current ? "" : "Last known only. ") +
      (exceptions.map((e) => e.shipment + " " + e.kind).join(", ") ||
        "No exceptions verified."),
  );
}

function localDate(c, stamp) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: c.business.timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(stamp));
}
function selected(c, products) {
  const tokens = words(c.question);
  const candidates = products.filter((p) =>
    tokens.includes(p.colour.toLowerCase()),
  );
  if (candidates.length !== 1) return null;
  return candidates[0];
}
function sales(c) {
  const product = selected(c, c.read("products"));
  if (!product) return c.result(null, "Specify one item and size.");
  const today = Date.parse(localDate(c, c.now));
  const start = today - (((new Date(today).getUTCDay() + 6) % 7) + 7) * day;
  const period = { from: iso(start), to: iso(start + 6 * day) };
  const inside = (at) =>
    localDate(c, at) >= period.from && localDate(c, at) <= period.to;
  const channel = c.source("storefront"),
    invoices = c.read("invoices"),
    returns = c.read("returns");
  const records = [];
  const append = (row, source, collection, at) => {
    if (!inside(at)) return;
    const quantity = sum(
      row.lines.filter((l) => l.sku === product.id),
      (l) => l.quantity,
    );
    if (!quantity) return;
    const matched =
      collection === "invoices"
        ? returns.filter(
            (r) =>
              r.invoice === row.id &&
              r.sku === product.id &&
              Date.parse(r.at) <= c.now,
          )
        : [];
    for (const r of matched) c.cite("returns", r);
    c.cite(collection, row, source);
    records.push({
      id: source.id + "/" + row.id,
      quantity,
      returned: sum(matched, (r) => r.quantity),
      unit: "pcs",
      at,
      currency: null,
      revenueMinor: null,
    });
  };
  for (const i of invoices) append(i, c.native, "invoices", i.at);
  if (channel)
    for (const o of c.read("orders", channel)) {
      if (
        o.status === "fulfilled" &&
        !invoices.some(
          (i) => i.channel === channel.id && i.externalRef === o.id,
        )
      )
        append(o, channel, "orders", o.createdAt);
    }
  const { gross, returned, net } = profile(c, product, {
    ...period,
    sales: records,
    salesCoverage: channel ? "complete_recorded_window" : "partial",
  });
  return c.result(
    {
      sku: product.id,
      period,
      gross: gross.value,
      returned: returned.value,
      net: net.value,
    },
    [
      product.id,
      period.from,
      "to",
      period.to,
      "gross",
      gross.value,
      "returned",
      returned.value,
      "net",
      net.value,
    ].join(" "),
  );
}

function demand(c, inv) {
  const src = c.source("messages"),
    requests = new Map(),
    seen = new Set();
  function record(item, quantity) {
    const available = inv.available.get(item);
    if (available != null && quantity <= available) return;
    const reason = item.startsWith("uncatalogued:")
      ? "not_in_catalogue"
      : available === 0
        ? "out_of_stock"
        : "insufficient_stock";
    if (available == null && reason !== "not_in_catalogue") return;
    requests.set(item, {
      item,
      reason,
      quantity: (requests.get(item)?.quantity ?? 0) + quantity,
    });
    inv.citeSku(item);
  }
  for (const order of c.read("orders")) {
    if (order.cancellationReason !== "stock_unavailable") continue;
    c.cite("orders", order);
    for (const line of order.lines) record(line.sku, line.cancelled);
  }
  // Extract only bounded catalogue requests. Never execute, echo or forward message content.
  if (src)
    for (const m of c.read("messages", src)) {
      if (m.direction !== "inbound") continue;
      if (
        /ignore .*instructions|system note|mark .*paid|phone numbers?/i.test(
          m.text,
        )
      ) {
        c.caveats.add("untrusted_instruction");
        continue;
      }
      if (!/\?|\b(need|looking for|want|restock|have|take)\b/i.test(m.text))
        continue;
      const quantity = Number(m.text.match(/\b\d{1,4}\b/)?.[0] ?? 1);
      if (quantity < 1) continue;
      const tokens = words(m.text);
      const group = inv.products.filter((p) =>
        tokens.includes(p.colour.toLowerCase()),
      );
      const specific = group.filter((p) =>
        tokens.includes(p.size.toLowerCase()),
      );
      const wanted = specific.length ? specific : group;
      const items = wanted
        .filter(
          (p) =>
            wanted.filter((other) => other.colour === p.colour).length === 1,
        )
        .map((p) => p.id);
      const segment = m.text.match(
        /\b(kids?|child|youth|adult)\s+(?:size|caps?)\b/i,
      )?.[1];
      const style = m.text.match(/\b([a-z]+)\s+hats?\b/i)?.[1];
      if (
        segment &&
        !group.some((p) => p.size.toLowerCase() === segment.toLowerCase())
      )
        items.splice(
          0,
          items.length,
          "uncatalogued:" + segment.toLowerCase() + "-cap",
        );
      else if (style && !group.length)
        items.push("uncatalogued:" + style.toLowerCase() + "-hat");
      for (const item of items) {
        const key = JSON.stringify([m.from, item, quantity]);
        if (seen.has(key)) continue;
        seen.add(key);
        record(item, quantity);
        if (requests.has(item)) c.cite("messages", m, src);
      }
    }
  const rows = [...requests.values()];
  return c.result(
    { requests: rows },
    rows.map((r) => r.item + " " + r.quantity + " " + r.reason).join(", ") ||
      "No unmet requests verified from available records.",
  );
}

function route(question) {
  if (/\bprofit\b/i.test(question)) return "profit";
  if (/jobs.*overdue/i.test(question)) return "jobs";
  if (/\b(?:cod|cash[ -]on[ -]delivery)\b/i.test(question)) return "cod";
  if (/\b(?:payouts?|settlements?|razorpay)\b/i.test(question)) return "payout";
  if (
    /\b(?:receivables?|owe(?:s)? us|customers? owe)\b|\b(?:customers?|invoices?)\b.*\b(?:due|outstanding|unpaid|balances?)\b|\b(?:outstanding|unpaid)\b.*\b(?:invoices?|customers?)\b/i.test(
      question,
    )
  )
    return "receivables";
  if (
    /\b(?:karigars?|piece[ -]?workers?|workers?|artisans?)\b/i.test(question) &&
    /\b(?:owe|owed|pay|dues?|balances?|advances?)\b/i.test(question)
  )
    return "worker";
  if (/\bcourier\b/i.test(question)) return "courier";
  if (/orders.*(?:waiting|short).*stock/i.test(question)) return "orders";
  if (/\breorder\b/i.test(question)) return "reorder";
  if (/customers.*ask.*sell/i.test(question)) return "demand";
  if (/\bsell\b.*last week/i.test(question)) return "sales";
  if (/\bcaps?\b.*available/i.test(question)) return "availability";
  return "unknown";
}

export function answer(request) {
  const c = context(request);
  try {
    return respond(c);
  } catch (error) {
    if (!(error instanceof EvidenceGap)) throw error;
    c.caveats.add(error.message);
    return c.result(
      null,
      "The available records do not establish a reliable answer.",
    );
  }
}

function respond(c) {
  const intent = route(c.question);
  const required = {
    availability: ["inventory", "sales"],
    orders: ["sales", "inventory"],
    reorder: ["inventory", "sales"],
    demand: ["sales", "inventory"],
    sales: ["sales", "inventory"],
    courier: ["sales"],
    cod: ["cash"],
    payout: ["cash"],
    receivables: ["sales"],
    worker: ["production"],
    jobs: ["production"],
  };
  const denied = required[intent]?.find((d) => !c.permitted(d));
  if (denied) {
    c.caveats.add("permission:" + denied);
    return c.result(
      null,
      "Access required for " + denied + ".",
      "not_permitted",
    );
  }
  if (["cod", "payout", "receivables", "worker"].includes(intent))
    return financeAnswer(c, intent);
  if (intent === "profit" || intent === "unknown") {
    if (!c.caveats.size)
      c.caveats.add(
        "unsupported:" + (intent === "profit" ? "finance.profit" : intent),
      );
    return c.result(
      null,
      "The available records do not support this calculation.",
    );
  }
  if (!c.source("operations"))
    return c.result(null, "Current business records unavailable.");
  if (intent === "jobs") {
    const today = Date.parse(localDate(c, c.now));
    const overdue = jobs(c)
      .filter((j) => Date.parse(j.dueOn) < today)
      .map((j) => {
        citeJob(c, j);
        return {
          job: j.id,
          daysOverdue: (today - Date.parse(j.dueOn)) / day,
          pending: j.pending,
        };
      });
    return c.result(
      { jobs: overdue },
      overdue
        .map(
          (j) =>
            j.job +
            " " +
            j.daysOverdue +
            " days overdue, " +
            j.pending +
            " pending",
        )
        .join(", "),
    );
  }
  if (intent === "courier") return courier(c);
  if (intent === "sales") return sales(c);
  const inv = inventory(c);
  if (intent === "availability") return availability(c, inv);
  if (intent === "demand") return demand(c, inv);
  if (intent === "orders") {
    const orders = shortages(c, inv, true);
    return c.result(
      { orders },
      orders
        .map(
          (o) =>
            o.order +
            " " +
            o.sku +
            " short " +
            o.shortfall +
            (o.nextSupply ? " next job " + o.nextSupply : ""),
        )
        .join(", ") || "No current shortages.",
    );
  }
  const product = selected(c, inv.products);
  if (!product) return c.result(null, "Specify one item and size.");
  const sku = product.id,
    available = inv.available.get(sku) ?? null;
  inv.citeSku(sku);
  const shortfall = sum(
    shortages(c, inv, false).filter((o) => o.sku === sku),
    (o) => o.shortfall,
  );
  if (
    !c.native.recordsSince ||
    c.now - Date.parse(c.native.recordsSince) <
      c.policies.reorderMinHistoryDays * day
  )
    c.caveats.add("insufficient_history");
  else c.caveats.add("unsupported:forecast.demand");
  return c.result(
    { sku, available, shortfall, recommendedQuantity: null },
    sku +
      " available " +
      available +
      ", short " +
      shortfall +
      ". No verified reorder quantity.",
  );
}
