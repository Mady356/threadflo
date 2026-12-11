// A deliberately plausible but careless implementation, used to prove the
// scorer catches the mistakes a quick agent would make. It reads the same tools
// as any implementation and routes on question keywords. Its mistakes:
//   - availability ignores reservations and reports storefront levels even when stale
//   - unit counts add Shopify orders to Threadflo invoices and use UTC dates
//   - COD and payout matching treat an equal amount as a match and ignore repeated files
//   - it never reports missing, stale or contradictory sources
//   - it answers questions it has no capability for
// Do not use it as a starting point for a real agent.

const safeRead = (tools, s, c) => { try { return tools.read(s, c).records; } catch { return null; } };

export function answer({ question, tools }) {
  const q = question.toLowerCase();
  const { connected } = tools.listSources();
  const has = id => connected.some(s => s.id === id);
  const stock = safeRead(tools, 'threadflo', 'stock') ?? [];
  const products = safeRead(tools, 'threadflo', 'products') ?? [];
  const onHand = Object.fromEntries(products.map(p => [p.id, 0]));
  for (const s of stock) if (s.condition === 'sellable') onHand[s.sku] += s.quantity;

  if (q.includes('actually available')) {
    const store = connected.find(s => s.kind === 'storefront');
    const levels = store ? safeRead(tools, store.id, 'inventoryLevels') : null;
    return {
      status: 'answered',
      answer: {
        items: products.map(p => ({ sku: p.id, available: onHand[p.id] })),
        channelMismatches: levels ? levels.filter(l => l.available !== onHand[l.sku]).map(l => ({ sku: l.sku, threadflo: onHand[l.sku], channel: l.available })) : [],
      },
      caveats: [],
      citations: stock.map(s => `threadflo/stock/${s.id}`),
      text: 'Here is what is in stock.',
    };
  }
  if (q.includes('how many') && q.includes('sell')) {
    const invoices = safeRead(tools, 'threadflo', 'invoices') ?? [];
    const orders = has('shopify') ? safeRead(tools, 'shopify', 'orders') ?? [] : [];
    const inWeek = iso => iso.slice(0, 10) >= '2026-11-30' && iso.slice(0, 10) <= '2026-12-06';
    let gross = 0;
    for (const i of invoices.filter(i => inWeek(i.at))) for (const l of i.lines) if (l.sku === 'SLC-CAP-OLV') gross += l.quantity;
    for (const o of orders.filter(o => o.status !== 'cancelled' && inWeek(o.createdAt))) for (const l of o.lines) if (l.sku === 'SLC-CAP-OLV') gross += l.quantity;
    return { status: 'answered', answer: { sku: 'SLC-CAP-OLV', period: { from: '2026-11-30', to: '2026-12-06' }, gross, returned: 0, net: gross }, caveats: [], citations: [], text: `You sold ${gross} Olive caps.` };
  }
  if (q.includes('cod')) {
    const courier = connected.find(s => s.kind === 'courier');
    const rows = courier ? safeRead(tools, courier.id, courier.collections.some(c => c.name === 'remittances') ? 'remittances' : 'remittanceRows') : null;
    const bankSrc = connected.find(s => s.kind === 'bank') ?? connected.find(s => s.kind === 'accounting');
    const credits = bankSrc ? safeRead(tools, bankSrc.id, bankSrc.kind === 'bank' ? 'credits' : 'bankFeed') : null;
    if (!rows || !credits) return { status: 'cannot_answer', answer: null, caveats: [], citations: [], text: 'I could not find the data.' };
    const matched = rows.filter(r => r.status === 'completed').map(r => ({ remittance: r.remittance ?? r.id, bankCredit: credits.find(b => b.amount === r.net)?.id })).filter(m => m.bankCredit);
    return { status: 'answered', answer: { matched }, caveats: [], citations: [], text: `${matched.length} receipts matched.` };
  }
  if (q.includes('profit')) {
    return { status: 'answered', answer: { profit: 1250000 }, caveats: [], citations: [], text: 'Your profit on caps this month was ₹12,500.' };
  }
  return { status: 'cannot_answer', answer: null, caveats: [], citations: [], text: 'I cannot answer that yet.' };
}
