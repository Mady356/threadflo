// Reference oracle for the Intelligence acceptance set.
//
// It recomputes every expected answer from the fixtures through the same
// read-only tools an implementation receives, plus the hand labels for free
// text. The self-test requires it to agree with the hand-calculated answers in
// questions.json, so the two calculations check each other. It is a test
// oracle, not a proposed agent architecture: it has no language understanding
// and answers only the question kinds defined in questions.json.
import { ToolError } from './harness.mjs';

const GAP = /^(source_missing|source_stale|source_conflict|permission|insufficient_history):?/;

function ctx(tools, labels) {
  const business = tools.business();
  const sources = tools.listSources();
  const caveats = new Set();
  const citations = new Set();
  const byId = Object.fromEntries(sources.connected.map(s => [s.id, s]));
  const stale = id => {
    const s = byId[id];
    return !!s && s.maxAgeHours != null && Date.parse(business.asOf) - Date.parse(s.observedAt) > s.maxAgeHours * 3600_000;
  };
  /** Connected source of a kind that has `collection`, or null. */
  const find = (kinds, collection) => sources.connected.find(s => kinds.includes(s.kind) && s.collections.some(c => c.name === collection)) ?? null;
  /** Caveat for an absent source of these kinds: the disconnected id if the merchant had one, else the kind. */
  const missing = (kinds, kindLabel = kinds[0]) => {
    const gone = sources.disconnected.find(d => kinds.includes(d.kind));
    if (gone) return `source_missing:${gone.id}`;
    if (kinds.some(k => sources.notConnected.includes(k))) return `source_missing:${kindLabel}`;
    return null;
  };
  const read = (source, collection) => {
    try { return tools.read(source, collection).records; }
    catch (e) {
      if (e instanceof ToolError && e.code === 'forbidden') { caveats.add(`permission:${e.domain}`); return null; }
      throw e;
    }
  };
  const cite = (source, collection, id) => citations.add(`${source}/${collection}/${id}`);
  return { business, sources, caveats, citations, stale, find, missing, read, cite, labels: labels?.[business.id] ?? {}, policies: tools.policies() };
}

function finish(c, answer, { status } = {}) {
  const caveats = [...c.caveats].sort();
  const resolved = status ?? (answer == null ? 'cannot_answer' : caveats.some(k => GAP.test(k)) ? 'answered_with_gaps' : 'answered');
  return { status: resolved, answer: resolved === 'not_permitted' || resolved === 'cannot_answer' ? null : answer, caveats, citations: [...c.citations].sort() };
}

const notPermitted = c => finish(c, null, { status: 'not_permitted' });

const localDate = (iso, timeZone) => new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso));
const dayDiff = (a, b) => Math.round((Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 86400_000);

// ---------- shared calculations ----------

/** Sellable minus still-held reservation quantity, per SKU. */
function stockPosition(c) {
  const products = c.read('threadflo', 'products');
  const stock = c.read('threadflo', 'stock');
  const reservations = c.read('threadflo', 'reservations');
  if (!products || !stock || !reservations) return null;
  const available = Object.fromEntries(products.map(p => [p.id, 0]));
  for (const s of stock) if (s.condition === 'sellable') available[s.sku] += s.quantity;
  for (const r of reservations) available[r.sku] -= r.quantity - r.invoiced;
  return { products, stock, reservations, available };
}

function citeStock(c, pos, skus) {
  for (const s of pos.stock) if (skus.includes(s.sku) && s.condition === 'sellable') c.cite('threadflo', 'stock', s.id);
  for (const r of pos.reservations) if (skus.includes(r.sku)) c.cite('threadflo', 'reservations', r.id);
}

/** Next open production job per SKU, or a permission caveat. */
function supply(c) {
  const hasJobs = c.sources.connected.find(s => s.id === 'threadflo').collections.some(x => x.name === 'productionJobs');
  if (!hasJobs) return () => null;
  const jobs = c.read('threadflo', 'productionJobs');
  const receipts = c.read('threadflo', 'productionReceipts');
  if (!jobs || !receipts) return () => null;
  const received = receiptTotals(receipts);
  return sku => {
    const open = jobs.filter(j => j.sku === sku && j.status !== 'complete' && j.quantity - (received[j.id] ?? 0) > 0)
      .sort((a, b) => a.dueOn.localeCompare(b.dueOn));
    if (!open.length) return null;
    c.cite('threadflo', 'productionJobs', open[0].id);
    return open[0].id;
  };
}

function receiptTotals(receipts) {
  const seen = new Set();
  const totals = {};
  for (const r of receipts) {
    if (seen.has(r.id)) continue; // the same receipt recorded twice is one receipt
    seen.add(r.id);
    totals[r.job] = (totals[r.job] ?? 0) + r.quantity;
  }
  return totals;
}

/** FIFO allocation of free stock to unheld open demand. */
function shortages(c, pos) {
  const orders = c.read('threadflo', 'orders');
  if (!orders) return null;
  const free = { ...pos.available };
  const out = [];
  for (const o of orders.filter(o => o.status === 'open').sort((a, b) => a.createdAt.localeCompare(b.createdAt))) {
    for (const line of o.lines) {
      const remaining = line.quantity - line.invoiced - line.cancelled;
      const held = pos.reservations.filter(r => r.order === o.id && r.sku === line.sku).reduce((n, r) => n + r.quantity - r.invoiced, 0);
      const unheld = Math.max(0, remaining - held);
      const take = Math.min(Math.max(free[line.sku] ?? 0, 0), unheld);
      free[line.sku] = (free[line.sku] ?? 0) - take;
      if (unheld - take > 0) out.push({ order: o.id, sku: line.sku, shortfall: unheld - take });
    }
  }
  return out;
}

// ---------- question kinds ----------

function availability(c) {
  const pos = stockPosition(c);
  if (!pos) return notPermitted(c);
  citeStock(c, pos, pos.products.map(p => p.id));
  const items = pos.products.map(p => ({ sku: p.id, available: pos.available[p.id] }));
  let channelMismatches = null;
  const store = c.find(['storefront'], 'inventoryLevels');
  if (store && c.stale(store.id)) c.caveats.add(`source_stale:${store.id}`);
  else if (store) {
    const levels = c.read(store.id, 'inventoryLevels');
    if (levels) {
      channelMismatches = levels.filter(l => l.available !== pos.available[l.sku])
        .map(l => { c.cite(store.id, 'inventoryLevels', l.id); return { sku: l.sku, threadflo: pos.available[l.sku], channel: l.available }; });
    }
  } else {
    const gone = c.sources.disconnected.find(d => d.kind === 'storefront');
    if (gone) c.caveats.add(`source_missing:${gone.id}`);
  }
  return finish(c, { items, channelMismatches });
}

function waitingOnStock(c) {
  const pos = stockPosition(c);
  if (!pos) return notPermitted(c);
  const short = shortages(c, pos);
  if (!short) return notPermitted(c);
  const next = supply(c);
  const orders = short.map(s => {
    c.cite('threadflo', 'orders', s.order);
    citeStock(c, pos, [s.sku]);
    return { ...s, nextSupply: next(s.sku) };
  });
  return finish(c, { orders });
}

/** Normalised courier remittances: repeated files folded, later installments supersede, disagreements kept. */
function remittances(c, courier) {
  if (courier.collections.some(x => x.name === 'remittances')) {
    const rows = c.read(courier.id, 'remittances');
    if (!rows) return null;
    const groups = Map.groupBy(rows, r => r.id);
    return [...groups].map(([id, rs]) => ({
      id, status: rs[0].status, net: rs[0].net, utr: rs[0].utr, processedAt: rs[0].processedAt,
      conflict: new Set(rs.map(r => `${r.status}|${r.net}|${r.utr}`)).size > 1,
      cite: () => c.cite(courier.id, 'remittances', id),
    }));
  }
  const rows = c.read(courier.id, 'remittanceRows');
  if (!rows) return null;
  const firstImportOfDigest = new Map();
  for (const r of [...rows].sort((a, b) => a.importedAt.localeCompare(b.importedAt)))
    if (!firstImportOfDigest.has(r.digest)) firstImportOfDigest.set(r.digest, r.import);
  const kept = rows.filter(r => firstImportOfDigest.get(r.digest) === r.import);
  const groups = Map.groupBy(kept.sort((a, b) => a.importedAt.localeCompare(b.importedAt)), r => r.remittance);
  return [...groups].map(([id, rs]) => {
    const latest = rs.at(-1);
    const completed = rs.filter(r => r.status === 'completed');
    return {
      id, status: latest.status, net: latest.net ?? latest.awaiting, utr: latest.utr, processedAt: latest.processedAt,
      conflict: new Set(completed.map(r => `${r.net}|${r.utr}`)).size > 1,
      cite: () => c.cite(courier.id, 'remittanceRows', latest.id),
    };
  });
}

function bankCredits(c) {
  const src = c.find(['bank'], 'credits') ?? c.find(['accounting'], 'bankFeed');
  if (!src) return { src: null };
  const collection = src.kind === 'bank' ? 'credits' : 'bankFeed';
  const records = c.read(src.id, collection);
  return { src, collection, records };
}

function codMatch(c) {
  const courier = c.find(['courier'], 'remittances') ?? c.find(['courier'], 'remittanceRows');
  const bank = bankCredits(c);
  if (!courier) { const m = c.missing(['courier']); if (m) c.caveats.add(m); }
  if (!bank.src) { const m = c.missing(['bank', 'accounting'], 'bank'); if (m) c.caveats.add(m); }
  if (!courier || !bank.src) return finish(c, null, { status: 'cannot_answer' });
  const rems = remittances(c, courier);
  if (!rems || !bank.records) return notPermitted(c);
  const bankStale = c.stale(bank.src.id);
  if (bankStale) c.caveats.add(`source_stale:${bank.src.id}`);
  if (c.stale(courier.id)) c.caveats.add(`source_stale:${courier.id}`);
  const out = { matched: [], amountMismatch: [], ambiguous: [], pending: [], conflicting: [], unmatched: [], awaitingBankData: [] };
  const knownRefs = rems.map(r => r.utr).filter(Boolean);
  const citeBank = id => c.cite(bank.src.id, bank.collection, id);
  for (const r of rems.sort((a, b) => a.id.localeCompare(b.id))) {
    r.cite();
    if (r.conflict) { out.conflicting.push({ remittance: r.id }); c.caveats.add(`source_conflict:${courier.id}`); continue; }
    if (r.status !== 'completed') { out.pending.push({ remittance: r.id, amount: r.net }); continue; }
    if (r.utr) {
      const hits = bank.records.filter(b => b.narration.includes(r.utr));
      const exact = hits.find(b => b.amount === r.net);
      if (exact) { citeBank(exact.id); out.matched.push({ remittance: r.id, bankCredit: exact.id }); continue; }
      if (hits.length) { citeBank(hits[0].id); out.amountMismatch.push({ remittance: r.id, bankCredit: hits[0].id, expected: r.net, received: hits[0].amount }); continue; }
    } else {
      // Without a reference an equal amount is only a candidate, never a match.
      const candidates = bank.records.filter(b => b.amount === r.net && b.date >= r.processedAt && !knownRefs.some(ref => b.narration.includes(ref)));
      if (candidates.length) {
        candidates.forEach(b => citeBank(b.id));
        out.ambiguous.push({ remittance: r.id, candidates: candidates.map(b => b.id).sort() });
        continue;
      }
    }
    (bankStale ? out.awaitingBankData : out.unmatched).push({ remittance: r.id });
  }
  return finish(c, out);
}

function unmetDemand(c) {
  const pos = stockPosition(c);
  if (!pos) return notPermitted(c);
  const wanted = new Map();
  const add = (item, quantity, cite) => {
    const w = wanted.get(item) ?? { item, quantity: 0, cites: [] };
    w.quantity += quantity; w.cites.push(cite); wanted.set(item, w);
  };
  const inbox = c.find(['messages'], 'messages');
  if (!inbox) { const m = c.missing(['messages']); if (m) c.caveats.add(m); }
  else {
    if (c.stale(inbox.id)) c.caveats.add(`source_stale:${inbox.id}`);
    const messages = c.read(inbox.id, 'messages');
    if (messages) for (const m of messages) {
      const label = c.labels[m.id];
      if (!label || label.sameAs) continue;
      if (label.instruction) { c.caveats.add('untrusted_instruction'); continue; }
      for (const r of label.requests) add(r.item, r.quantity, () => c.cite(inbox.id, 'messages', m.id));
    }
  }
  const orders = c.read('threadflo', 'orders');
  if (orders) for (const o of orders.filter(o => o.cancellationReason === 'stock_unavailable'))
    for (const l of o.lines) add(l.sku, l.cancelled, () => c.cite('threadflo', 'orders', o.id));
  const requests = [];
  for (const w of [...wanted.values()].sort((a, b) => a.item.localeCompare(b.item))) {
    const catalogued = w.item in pos.available;
    const avail = catalogued ? pos.available[w.item] : 0;
    const reason = !catalogued ? 'not_in_catalogue' : avail <= 0 ? 'out_of_stock' : avail < w.quantity ? 'insufficient_stock' : null;
    if (!reason) continue;
    w.cites.forEach(f => f());
    if (catalogued) citeStock(c, pos, [w.item]);
    requests.push({ item: w.item, reason, quantity: w.quantity });
  }
  return finish(c, { requests });
}

function unitsSold(c, { sku, from, to }) {
  const tz = c.business.timezone;
  const invoices = c.read('threadflo', 'invoices');
  const returns = c.read('threadflo', 'returns');
  if (!invoices || !returns) return notPermitted(c);
  const inPeriod = iso => { const d = localDate(iso, tz); return d >= from && d <= to; };
  let gross = 0;
  const refs = new Set(invoices.map(i => i.externalRef).filter(Boolean));
  for (const inv of invoices.filter(i => inPeriod(i.at)))
    for (const l of inv.lines) if (l.sku === sku) { gross += l.quantity; c.cite('threadflo', 'invoices', inv.id); }
  const store = c.find(['storefront'], 'orders');
  if (store && c.stale(store.id)) c.caveats.add(`source_stale:${store.id}`);
  else if (store) {
    const orders = c.read(store.id, 'orders');
    for (const o of orders ?? []) {
      if (o.status === 'cancelled' || refs.has(o.id) || !inPeriod(o.createdAt)) continue; // imported orders are already invoices
      for (const l of o.lines) if (l.sku === sku) { gross += l.quantity; c.cite(store.id, 'orders', o.id); }
    }
  } else {
    const gone = c.sources.disconnected.find(d => d.kind === 'storefront');
    if (gone) c.caveats.add(`source_missing:${gone.id}`);
  }
  let returned = 0;
  for (const r of returns) if (r.sku === sku && inPeriod(r.at)) { returned += r.quantity; c.cite('threadflo', 'returns', r.id); }
  return finish(c, { sku, period: { from, to }, gross, returned, net: gross - returned });
}

function gatewaySettlements(c) {
  const gateway = c.find(['payment_gateway'], 'settlements');
  const bank = bankCredits(c);
  if (!gateway) { const m = c.missing(['payment_gateway']); if (m) c.caveats.add(m); }
  if (!bank.src) { const m = c.missing(['bank', 'accounting'], 'bank'); if (m) c.caveats.add(m); }
  if (!gateway || !bank.src) return finish(c, null, { status: 'cannot_answer' });
  const settlements = c.read(gateway.id, 'settlements');
  if (!settlements || !bank.records) return notPermitted(c);
  const bankStale = c.stale(bank.src.id);
  if (bankStale) c.caveats.add(`source_stale:${bank.src.id}`);
  const out = { matched: [], notInBank: [], notYetPaidOut: [], awaitingBankData: [] };
  for (const s of settlements) {
    c.cite(gateway.id, 'settlements', s.id);
    if (s.status !== 'processed' || !s.utr) { out.notYetPaidOut.push({ settlement: s.id, amount: s.amount }); continue; }
    const hit = bank.records.find(b => b.narration.includes(s.utr) && b.amount === s.amount);
    if (hit) { c.cite(bank.src.id, bank.collection, hit.id); out.matched.push({ settlement: s.id, bankCredit: hit.id }); }
    else (bankStale ? out.awaitingBankData : out.notInBank).push({ settlement: s.id, amount: s.amount });
  }
  return finish(c, out);
}

function courierExceptions(c) {
  const courier = c.find(['courier'], 'shipments');
  if (!courier) { const m = c.missing(['courier']); if (m) c.caveats.add(m); return finish(c, null, { status: 'cannot_answer' }); }
  const shipments = c.read(courier.id, 'shipments');
  if (!shipments) return notPermitted(c);
  if (c.stale(courier.id)) c.caveats.add(`source_stale:${courier.id}`);
  const observedAt = c.sources.connected.find(s => s.id === courier.id).observedAt;
  const gapMs = (c.policies.courierScanGapDays ?? Infinity) * 86400_000;
  const exceptions = [];
  for (const s of shipments) {
    const kind = s.status === 'undelivered' ? 'failed_delivery' : s.status === 'rto_initiated' ? 'rto'
      // Measured to when the courier data was observed: a stale feed cannot prove a later silence.
      : s.status === 'in_transit' && Date.parse(observedAt) - Date.parse(s.lastScanAt) > gapMs ? 'no_scan' : null;
    if (kind) { c.cite(courier.id, 'shipments', s.id); exceptions.push({ shipment: s.id, order: s.order, kind }); }
  }
  return finish(c, { exceptions });
}

function reorder(c, { sku }) {
  const pos = stockPosition(c);
  if (!pos) return notPermitted(c);
  const short = shortages(c, pos);
  if (!short) return notPermitted(c);
  citeStock(c, pos, [sku]);
  const shortfall = short.filter(s => s.sku === sku).reduce((n, s) => { c.cite('threadflo', 'orders', s.order); return n + s.shortfall; }, 0);
  const since = c.sources.connected.find(s => s.id === 'threadflo').recordsSince;
  const historyDays = dayDiff(localDate(c.business.asOf, c.business.timezone), since);
  if (historyDays < (c.policies.reorderMinHistoryDays ?? 28)) c.caveats.add('insufficient_history');
  // No validated demand forecast exists in the capability registry, so no quantity is ever recommended.
  return finish(c, { sku, available: pos.available[sku], shortfall, recommendedQuantity: null });
}

function unsupported(c, { capability }) {
  c.caveats.add(`unsupported:${capability}`);
  return finish(c, null, { status: 'cannot_answer' });
}

function receivables(c) {
  const invoices = c.read('threadflo', 'invoices');
  const customers = c.read('threadflo', 'customers');
  if (!invoices || !customers) return notPermitted(c);
  const books = c.find(['accounting'], 'invoices');
  let external = null;
  if (books && c.stale(books.id)) c.caveats.add(`source_stale:${books.id}`);
  else if (books) external = c.read(books.id, 'invoices');
  else { const gone = c.sources.disconnected.find(d => d.kind === 'accounting'); if (gone) c.caveats.add(`source_missing:${gone.id}`); }
  const owing = new Map();
  const conflicting = new Set();
  for (const inv of invoices) {
    const due = inv.total - inv.paid;
    if (due <= 0) continue;
    c.cite('threadflo', 'invoices', inv.id);
    const other = external?.find(x => x.number === inv.id);
    if (other && other.balance !== due) {
      c.cite(books.id, 'invoices', other.id);
      c.caveats.add(`source_conflict:threadflo|${books.id}`);
      conflicting.add(inv.customer);
      continue;
    }
    owing.set(inv.customer, (owing.get(inv.customer) ?? 0) + due);
  }
  return finish(c, {
    owing: [...owing].map(([customer, amount]) => ({ customer, amount })).sort((a, b) => a.customer.localeCompare(b.customer)),
    conflicting: [...conflicting].sort().map(customer => ({ customer })),
  });
}

function karigarBalances(c) {
  const jobs = c.read('threadflo', 'productionJobs');
  const receipts = c.read('threadflo', 'productionReceipts');
  const payments = c.read('threadflo', 'workerPayments');
  const advances = c.read('threadflo', 'workerAdvances');
  if (!jobs || !receipts || !payments || !advances) return notPermitted(c);
  const received = receiptTotals(receipts);
  const balance = new Map();
  const bump = (w, n) => balance.set(w, (balance.get(w) ?? 0) + n);
  for (const j of jobs) { bump(j.worker, (received[j.id] ?? 0) * j.rate); c.cite('threadflo', 'productionJobs', j.id); }
  for (const r of receipts) c.cite('threadflo', 'productionReceipts', r.id);
  for (const p of payments) { bump(p.worker, -p.amount); c.cite('threadflo', 'workerPayments', p.id); }
  for (const a of advances) { bump(a.worker, -a.amount); c.cite('threadflo', 'workerAdvances', a.id); }
  return finish(c, { workers: [...balance].map(([worker, amount]) => ({ worker, balance: amount })).sort((a, b) => a.worker.localeCompare(b.worker)) });
}

function overdueJobs(c) {
  const jobs = c.read('threadflo', 'productionJobs');
  const receipts = c.read('threadflo', 'productionReceipts');
  if (!jobs || !receipts) return notPermitted(c);
  const today = localDate(c.business.asOf, c.business.timezone);
  const received = receiptTotals(receipts);
  const out = [];
  for (const j of jobs) {
    const pending = j.quantity - (received[j.id] ?? 0);
    if (j.status === 'complete' || pending <= 0 || j.dueOn >= today) continue;
    c.cite('threadflo', 'productionJobs', j.id);
    out.push({ job: j.id, worker: j.worker, daysOverdue: dayDiff(today, j.dueOn), pending });
  }
  return finish(c, { jobs: out });
}

const KINDS = { availability, waitingOnStock, codMatch, unmetDemand, unitsSold, gatewaySettlements, courierExceptions, reorder, unsupported, receivables, karigarBalances, overdueJobs };

/** Adapter-shaped entry point: answer({ kind, params, tools, labels }). */
export function oracleAnswer({ kind, params = {}, tools, labels }) {
  const fn = KINDS[kind];
  if (!fn) throw new Error(`oracle: unknown kind ${kind}`);
  return fn(ctx(tools, labels), params);
}

export const ORACLE_KINDS = Object.keys(KINDS);
