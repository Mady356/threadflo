/**
 * Deterministic SYNTHETIC merchant records for decision investigations.
 *
 * Two fictional businesses with different integration combinations:
 * - Saffron Lane Caps (name reused from the #101 acceptance set): an Indian
 *   online cap seller with Threadflo, Shopify, a courier aggregator, Razorpay
 *   and WhatsApp. Modelled on a Palitu-like business; no real Palitu data.
 * - Kumaon Knits (also from #101): a knitwear shop with Threadflo only, used
 *   to show how investigations degrade when sources are not connected.
 *
 * Daily demand is simulated per colourway and sales are capped by stock, so
 * stockouts hide demand exactly as they would in a real shop. Only part of the
 * hidden demand becomes visible as inquiries or searches.
 */

export type Integration = "threadflo" | "shopify" | "courier" | "payments" | "whatsapp";

export type Colourway = {
  sku: string;
  design: string;
  colour: string;
  cost: number;
  launched: string;
  /** Visual attributes as a visual classifier would tag them (synthetic). */
  visual: string[];
};

export type Design = {
  id: string;
  name: string;
  construction: string;
  material: string;
  tier: "value" | "mid" | "premium";
  page: { photos: number; back_or_inside_photo: boolean; size_chart: "with_measurements" | "present_unverified" | "absent"; material_stated: boolean; description_words: number };
  supplier: string;
  /** Competitor study that covers this design, if any. */
  study?: string;
};

export type OrderLine = {
  id: string;
  date: string; // IST calendar date
  channel: "shop" | "online";
  sku: string;
  qty: number;
  list_price: number;
  paid: number; // per unit after discount
  discount_code: string | null;
  payment: "cod" | "prepaid" | "upi" | "cash";
  pin: string | null;
  courier: string | null;
  outcome: "delivered" | "rto" | "in_transit" | "counter";
  delivered_days: number | null;
  returned: boolean;
  customer: string; // pseudonymous id, synthetic
};

export type Receipt = { id: string; sku: string; ordered_on: string; received_on: string; qty: number; unit_cost: number; supplier: string };

export type Inquiry = {
  id: string;
  date: string;
  channel: "whatsapp" | "instagram_dm";
  customer: string;
  topic: "availability" | "size_fit" | "material" | "new_design" | "bulk" | "delivery";
  sku: string | null;
  design_requested: string | null;
  text: string;
  outcome: "sold" | "no_stock" | "no_reply" | "answered";
};

export type SearchWeek = { week_start: string; term: string; searches: number; zero_available_results: number };

export type DayRecord = { sku: string; date: string; opening: number; sold: number; sessions: number; add_to_carts: number; price: number };

export type MerchantData = {
  id: string;
  label: string;
  synthetic: true;
  category: string;
  description: string;
  timezone: "Asia/Kolkata";
  as_of: string;
  integrations: Integration[];
  designs: Design[];
  colourways: Colourway[];
  suppliers: { id: string; name: string; quoted_lead_days: number }[];
  prices: { sku: string; from: string; price: number; mrp: number }[];
  promotions: { code: string; from: string; to: string; pct: number; scope: string }[];
  days: DayRecord[];
  orders: OrderLine[];
  receipts: Receipt[];
  inquiries: Inquiry[];
  searches: SearchWeek[];
  stock: { sku: string; on_hand: number; oldest_unit_received: string }[];
};

/** Small deterministic PRNG (mulberry32). */
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function poisson(r: () => number, lambda: number) {
  if (lambda <= 0) return 0;
  const L = Math.exp(-lambda);
  let k = 0, p = 1;
  do { k++; p *= r(); } while (p > L);
  return k - 1;
}
export const addDays = (d: string, n: number) => new Date(Date.parse(d + "T00:00:00Z") + n * 86_400_000).toISOString().slice(0, 10);
export const daysBetween = (a: string, b: string) => Math.round((Date.parse(b + "T00:00:00Z") - Date.parse(a + "T00:00:00Z")) / 86_400_000);

/** IST calendar date of an instant. */
export const istDate = (iso: string) => new Date(Date.parse(iso) + 330 * 60_000).toISOString().slice(0, 10);

type SkuPlan = {
  sku: string;
  base: number; // mean units/day at reference price, before season
  season: "summer" | "winter" | "flat";
  elasticity: number;
  online: number; // share of demand online
  inquireOnStockout: number; // share of unmet demand that becomes a visible inquiry
  substitute?: string; // sku shoppers fall back to
};

type Spec = {
  id: string; label: string; category: string; description: string; seed: number; integrations: Integration[];
  designs: Design[]; colourways: Colourway[]; suppliers: MerchantData["suppliers"];
  plans: SkuPlan[];
  prices: MerchantData["prices"]; promotions: MerchantData["promotions"];
  initial: Record<string, { qty: number; received: string }>;
  /** Purchase orders placed on a date; received after the supplier's actual lead time. */
  orders: { sku: string; on: string; qty: number; lead: number }[];
  pins: { pin: string; weight: number; rto: number; days: number }[];
  extraInquiries: Omit<Inquiry, "id">[];
  searchTerms: { term: string; skus: string[]; perUnitDemand: number }[];
  returnRate: Record<string, number>;
};

const AS_OF = "2026-12-12T18:29:00Z"; // 23:59 IST, end of the last simulated day
const START = "2026-06-15";
const END = "2026-12-12";

function season(kind: SkuPlan["season"], date: string) {
  const m = Number(date.slice(5, 7));
  if (kind === "flat") return 1;
  // Caps: peak Apr–Jun, softer through monsoon and winter. Knitwear: Nov–Jan.
  if (kind === "summer") return [0.8, 0.9, 1.1, 1.3, 1.35, 1.25, 1.0, 0.95, 1.0, 1.0, 0.85, 0.75][m - 1];
  return [1.6, 1.1, 0.5, 0.2, 0.1, 0.1, 0.1, 0.15, 0.3, 0.7, 1.4, 1.8][m - 1];
}

function priceOn(spec: Spec, sku: string, date: string) {
  const rows = spec.prices.filter((p) => p.sku === sku && p.from <= date).sort((a, b) => a.from.localeCompare(b.from));
  return rows.at(-1)!;
}
function promoOn(spec: Spec, sku: string, date: string) {
  const design = spec.colourways.find((c) => c.sku === sku)!.design;
  return spec.promotions.find((p) => p.from <= date && date <= p.to && (p.scope === "all" || p.scope === design || p.scope === sku)) ?? null;
}

function simulate(spec: Spec): MerchantData {
  const r = rng(spec.seed);
  const stock = new Map<string, { qty: number; received: string }[]>();
  for (const c of spec.colourways) stock.set(c.sku, spec.initial[c.sku] ? [{ ...spec.initial[c.sku] }] : []);
  const receipts: Receipt[] = spec.orders.map((o, i) => ({
    id: `GRN-${1000 + i}`, sku: o.sku, ordered_on: o.on, received_on: addDays(o.on, o.lead), qty: o.qty,
    unit_cost: spec.colourways.find((c) => c.sku === o.sku)!.cost, supplier: spec.designs.find((d) => d.id === spec.colourways.find((c) => c.sku === o.sku)!.design)!.supplier,
  }));
  const days: DayRecord[] = [];
  const orders: OrderLine[] = [];
  const inquiries: Inquiry[] = [];
  const unmet = new Map<string, number>(); // sku|week -> unmet units
  let n = 0, q = 0;
  const pinTotal = spec.pins.reduce((s, p) => s + p.weight, 0);
  const pickPin = () => { let x = r() * pinTotal; for (const p of spec.pins) { x -= p.weight; if (x <= 0) return p; } return spec.pins[0]; };
  for (let d = START; d <= END; d = addDays(d, 1)) {
    for (const rec of receipts) if (rec.received_on === d) stock.get(rec.sku)!.push({ qty: rec.qty, received: d });
    const dayPending: { plan: SkuPlan; want: number }[] = [];
    for (const plan of spec.plans) {
      const cw = spec.colourways.find((c) => c.sku === plan.sku)!;
      if (cw.launched > d) continue;
      const pr = priceOn(spec, plan.sku, d);
      const promo = promoOn(spec, plan.sku, d);
      const effective = pr.price * (1 - (promo?.pct ?? 0) / 100);
      const ref = spec.prices.filter((p) => p.sku === plan.sku)[0].price;
      const lambda = plan.base * season(plan.season, d) * Math.pow(effective / ref, -plan.elasticity) * (d.slice(5) >= "10-15" && d.slice(5) <= "11-05" ? 1.15 : 1);
      const want = poisson(r, lambda);
      dayPending.push({ plan, want });
    }
    for (const { plan, want } of dayPending) {
      const lots = stock.get(plan.sku)!;
      const opening = lots.reduce((s, l) => s + l.qty, 0);
      const pr = priceOn(spec, plan.sku, d);
      const promo = promoOn(spec, plan.sku, d);
      let sold = 0;
      for (let u = 0; u < want; u++) {
        const online = r() < plan.online;
        const lot = lots.find((l) => l.qty > 0);
        if (!lot) {
          const k = `${plan.sku}|${d}`;
          unmet.set(k, (unmet.get(k) ?? 0) + 1);
          if (r() < plan.inquireOnStockout) {
            const cust = `C-${Math.floor(r() * 900000 + 100000)}`;
            const cw = spec.colourways.find((c) => c.sku === plan.sku)!;
            const design = spec.designs.find((x) => x.id === cw.design)!;
            inquiries.push({ id: `INQ-${++q}`, date: d, channel: r() < 0.8 ? "whatsapp" : "instagram_dm", customer: cust, topic: "availability", sku: plan.sku, design_requested: null, text: `Is the ${design.name} in ${cw.colour}${cw.sku.endsWith("-L") ? " size L" : ""} available?`, outcome: "no_stock" });
            // Some of those customers buy the substitute instead.
            if (plan.substitute && r() < 0.35) {
              const sl = stock.get(plan.substitute)!.find((l) => l.qty > 0);
              if (sl) {
                sl.qty--;
                const sp = priceOn(spec, plan.substitute, d);
                orders.push(line(++n, d, online, plan.substitute, sp.price, sp.price, null, cust, true));
              }
            }
          }
          continue;
        }
        lot.qty--;
        sold++;
        const paid = Math.round(pr.price * (1 - (promo && (online || r() < 0.3) ? promo.pct : 0) / 100));
        orders.push(line(++n, d, online, plan.sku, pr.price, paid, paid < pr.price ? promo!.code : null, `C-${Math.floor(r() * 900000 + 100000)}`, false));
      }
      const sessions = Math.round((want * 14 + poisson(r, 6)) * (spec.integrations.includes("shopify") ? 1 : 0));
      days.push({ sku: plan.sku, date: d, opening, sold, sessions, add_to_carts: Math.round(sessions ? Math.min(sessions, sold * 1.9 + poisson(r, 1)) : 0), price: pr.price });
    }
  }
  function line(i: number, date: string, online: boolean, sku: string, list: number, paid: number, code: string | null, customer: string, substitute: boolean): OrderLine {
    const cod = online && r() < 0.42;
    const pin = online ? pickPin() : null;
    const ret = r() < (spec.returnRate[sku] ?? 0.03);
    const shipped = online && spec.integrations.includes("courier");
    const rto = shipped && pin ? r() < pin.rto * (cod ? 1.6 : 0.4) : false;
    const recent = daysBetween(date, END) < 4;
    return {
      id: `SO-${String(i).padStart(5, "0")}`, date, channel: online ? "online" : "shop", sku, qty: 1, list_price: list, paid, discount_code: code,
      payment: online ? (cod ? "cod" : "prepaid") : r() < 0.6 ? "upi" : "cash", pin: pin?.pin ?? null, courier: shipped ? (r() < 0.55 ? "Courier A" : "Courier B") : null,
      outcome: !online ? "counter" : recent ? "in_transit" : rto ? "rto" : "delivered", delivered_days: online && !rto && !recent && pin ? Math.max(1, Math.round(pin.days + (r() - 0.5) * 2)) : null,
      returned: !rto && ret, customer: substitute ? customer : customer,
    };
  }
  for (const e of spec.extraInquiries) inquiries.push({ ...e, id: `INQ-${++q}` });
  inquiries.sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
  // Weekly storefront searches (Shopify search terms), from latent demand including unmet demand.
  const searches: SearchWeek[] = [];
  if (spec.integrations.includes("shopify")) {
    for (let w = START; w <= END; w = addDays(w, 7)) {
      for (const t of spec.searchTerms) {
        let want = 0, zero = 0;
        for (let i = 0; i < 7; i++) {
          const d = addDays(w, i);
          for (const sku of t.skus) {
            const sold = days.find((x) => x.sku === sku && x.date === d)?.sold ?? 0;
            const miss = unmet.get(`${sku}|${d}`) ?? 0;
            want += sold + miss;
            if ((days.find((x) => x.sku === sku && x.date === d)?.opening ?? 1) === 0) zero += Math.round((sold + miss) * t.perUnitDemand);
          }
        }
        const s = poisson(r, want * t.perUnitDemand + (t.skus.length ? 0 : 3));
        searches.push({ week_start: w, term: t.term, searches: s, zero_available_results: Math.min(s, zero) });
      }
    }
  }
  return {
    id: spec.id, label: spec.label, synthetic: true, category: spec.category, description: spec.description, timezone: "Asia/Kolkata", as_of: AS_OF,
    integrations: spec.integrations, designs: spec.designs, colourways: spec.colourways, suppliers: spec.suppliers, prices: spec.prices, promotions: spec.promotions,
    days, orders, receipts, inquiries, searches,
    stock: spec.colourways.map((c) => {
      const lots = stock.get(c.sku)!.filter((l) => l.qty > 0);
      return { sku: c.sku, on_hand: lots.reduce((s, l) => s + l.qty, 0), oldest_unit_received: lots[0]?.received ?? "" };
    }),
  };
}

const capPage = (photos: number, back: boolean, chart: Design["page"]["size_chart"], material: boolean, words: number): Design["page"] => ({ photos, back_or_inside_photo: back, size_chart: chart, material_stated: material, description_words: words });

export function saffronLane(): MerchantData {
  const designs: Design[] = [
    { id: "classic", name: "Classic Cotton Cap", construction: "6-panel curved-brim baseball cap", material: "cotton twill", tier: "value", page: capPage(5, true, "with_measurements", true, 140), supplier: "SUP-TIRUPUR" },
    { id: "webcode", name: "Webcode Spider Cap", construction: "6-panel embroidered baseball cap, adjustable strap", material: "cotton", tier: "mid", page: capPage(3, false, "absent", true, 60), supplier: "SUP-DELHI", study: "caps" },
    { id: "trucker", name: "Turbo Trucker Cap", construction: "5-panel foam-front mesh trucker, snapback", material: "polyester mesh", tier: "mid", page: capPage(4, false, "present_unverified", false, 45), supplier: "SUP-DELHI", study: "caps-round-2" },
    { id: "denim", name: "Washed Denim Cap", construction: "6-panel washed denim baseball cap", material: "cotton denim", tier: "mid", page: capPage(2, false, "absent", true, 30), supplier: "SUP-TIRUPUR" },
    { id: "beanie", name: "Rib Knit Beanie", construction: "double-layer rib knit beanie", material: "acrylic wool blend", tier: "value", page: capPage(4, true, "absent", true, 80), supplier: "SUP-LUDHIANA" },
  ];
  const cw = (sku: string, design: string, colour: string, cost: number, launched: string, visual: string[]): Colourway => ({ sku, design, colour, cost, launched, visual });
  const colourways = [
    cw("SLC-CLS-OLV", "classic", "Olive", 210, "2026-03-01", ["solid", "earth-tone", "no-logo"]),
    cw("SLC-CLS-BLK", "classic", "Black", 210, "2026-03-01", ["solid", "dark", "no-logo"]),
    cw("SLC-CLS-BGE", "classic", "Beige", 210, "2026-03-01", ["solid", "earth-tone", "no-logo"]),
    cw("SLC-CLS-SND", "classic", "Sand", 210, "2026-05-01", ["solid", "pastel", "no-logo"]),
    cw("SLC-WEB-BLK", "webcode", "Black", 330, "2026-04-10", ["embroidered", "licensed-style motif", "dark"]),
    cw("SLC-TRK-BLK-M", "trucker", "Black M", 290, "2026-04-01", ["mesh-back", "dark", "foam-front"]),
    cw("SLC-TRK-BLK-L", "trucker", "Black L", 290, "2026-04-01", ["mesh-back", "dark", "foam-front"]),
    cw("SLC-TRK-TEL-M", "trucker", "Teal M", 290, "2026-04-01", ["mesh-back", "bright", "foam-front"]),
    cw("SLC-DNM-IND", "denim", "Indigo", 280, "2026-02-01", ["washed", "dark", "no-logo"]),
    cw("SLC-DNM-LGT", "denim", "Light wash", 280, "2026-02-01", ["washed", "light", "no-logo"]),
    cw("SLC-BNE-GRY", "beanie", "Grey", 150, "2026-01-10", ["rib-knit", "neutral"]),
    cw("SLC-BNE-MRN", "beanie", "Maroon", 150, "2026-01-10", ["rib-knit", "dark"]),
  ];
  const P = (sku: string, from: string, price: number, mrp: number) => ({ sku, from, price, mrp });
  return simulate({
    id: "saffron-lane", label: "Saffron Lane Caps", category: "caps and headwear", seed: 20261212,
    description: "Fictional Indian online cap seller (Mumbai). Threadflo + Shopify + courier aggregator + Razorpay + WhatsApp. Synthetic records only.",
    integrations: ["threadflo", "shopify", "courier", "payments", "whatsapp"],
    designs, colourways,
    suppliers: [{ id: "SUP-TIRUPUR", name: "Tirupur cap workshop (synthetic)", quoted_lead_days: 12 }, { id: "SUP-DELHI", name: "Delhi embroidery unit (synthetic)", quoted_lead_days: 14 }, { id: "SUP-LUDHIANA", name: "Ludhiana knit unit (synthetic)", quoted_lead_days: 20 }],
    plans: [
      { sku: "SLC-CLS-OLV", base: 3.2, season: "summer", elasticity: 1.2, online: 0.75, inquireOnStockout: 0.25 },
      { sku: "SLC-CLS-BLK", base: 2.6, season: "summer", elasticity: 1.2, online: 0.75, inquireOnStockout: 0.2 },
      { sku: "SLC-CLS-BGE", base: 1.6, season: "summer", elasticity: 1.2, online: 0.75, inquireOnStockout: 0.2 },
      { sku: "SLC-CLS-SND", base: 0.12, season: "summer", elasticity: 1.2, online: 0.75, inquireOnStockout: 0.2 },
      { sku: "SLC-WEB-BLK", base: 1.5, season: "flat", elasticity: 2.2, online: 0.85, inquireOnStockout: 0.2 },
      { sku: "SLC-TRK-BLK-M", base: 0.9, season: "summer", elasticity: 1.4, online: 0.8, inquireOnStockout: 0.2 },
      { sku: "SLC-TRK-BLK-L", base: 1.1, season: "summer", elasticity: 1.4, online: 0.8, inquireOnStockout: 0.3, substitute: "SLC-TRK-BLK-M" },
      { sku: "SLC-TRK-TEL-M", base: 0.6, season: "summer", elasticity: 1.4, online: 0.8, inquireOnStockout: 0.2 },
      { sku: "SLC-DNM-IND", base: 0.25, season: "summer", elasticity: 1.3, online: 0.7, inquireOnStockout: 0.1 },
      { sku: "SLC-DNM-LGT", base: 0.08, season: "summer", elasticity: 1.3, online: 0.7, inquireOnStockout: 0.1 },
      { sku: "SLC-BNE-GRY", base: 1.0, season: "winter", elasticity: 1.0, online: 0.6, inquireOnStockout: 0.2 },
      { sku: "SLC-BNE-MRN", base: 0.6, season: "winter", elasticity: 1.0, online: 0.6, inquireOnStockout: 0.2 },
    ],
    prices: [
      P("SLC-CLS-OLV", "2026-01-01", 599, 799), P("SLC-CLS-BLK", "2026-01-01", 599, 799), P("SLC-CLS-BGE", "2026-01-01", 599, 799), P("SLC-CLS-SND", "2026-01-01", 599, 799),
      P("SLC-WEB-BLK", "2026-01-01", 749, 999), P("SLC-WEB-BLK", "2026-09-01", 849, 1099),
      P("SLC-TRK-BLK-M", "2026-01-01", 849, 1099), P("SLC-TRK-BLK-L", "2026-01-01", 849, 1099), P("SLC-TRK-TEL-M", "2026-01-01", 849, 1099),
      P("SLC-TRK-BLK-M", "2026-10-20", 899, 1199), P("SLC-TRK-BLK-L", "2026-10-20", 899, 1199), P("SLC-TRK-TEL-M", "2026-10-20", 899, 1199),
      P("SLC-DNM-IND", "2026-01-01", 699, 899), P("SLC-DNM-LGT", "2026-01-01", 699, 899),
      P("SLC-BNE-GRY", "2026-01-01", 499, 699), P("SLC-BNE-MRN", "2026-01-01", 499, 699),
    ],
    promotions: [
      { code: "MONSOON15", from: "2026-07-01", to: "2026-07-31", pct: 15, scope: "all" },
      { code: "FEST20", from: "2026-10-15", to: "2026-11-05", pct: 20, scope: "all" },
      { code: "WEB10", from: "2026-11-15", to: "2026-12-12", pct: 10, scope: "webcode" },
    ],
    initial: {
      "SLC-CLS-OLV": { qty: 120, received: "2026-06-01" }, "SLC-CLS-BLK": { qty: 110, received: "2026-06-01" }, "SLC-CLS-BGE": { qty: 70, received: "2026-06-01" },
      "SLC-CLS-SND": { qty: 60, received: "2026-05-01" }, "SLC-WEB-BLK": { qty: 70, received: "2026-06-05" }, "SLC-TRK-BLK-M": { qty: 40, received: "2026-05-20" },
      "SLC-TRK-BLK-L": { qty: 45, received: "2026-05-20" }, "SLC-TRK-TEL-M": { qty: 30, received: "2026-05-20" }, "SLC-DNM-IND": { qty: 60, received: "2026-02-01" },
      "SLC-DNM-LGT": { qty: 150, received: "2026-02-01" }, "SLC-BNE-GRY": { qty: 90, received: "2026-01-10" }, "SLC-BNE-MRN": { qty: 70, received: "2026-01-10" },
    },
    orders: [
      { sku: "SLC-CLS-OLV", on: "2026-07-10", qty: 150, lead: 13 }, { sku: "SLC-CLS-OLV", on: "2026-09-05", qty: 150, lead: 15 }, { sku: "SLC-CLS-OLV", on: "2026-10-28", qty: 120, lead: 18 },
      { sku: "SLC-CLS-BLK", on: "2026-07-20", qty: 140, lead: 12 }, { sku: "SLC-CLS-BLK", on: "2026-09-25", qty: 140, lead: 14 }, { sku: "SLC-CLS-BLK", on: "2026-10-28", qty: 150, lead: 13 },
      { sku: "SLC-CLS-BGE", on: "2026-08-10", qty: 100, lead: 12 }, { sku: "SLC-CLS-BGE", on: "2026-10-25", qty: 80, lead: 11 },
      { sku: "SLC-WEB-BLK", on: "2026-07-25", qty: 90, lead: 16 }, { sku: "SLC-WEB-BLK", on: "2026-10-01", qty: 80, lead: 15 }, { sku: "SLC-WEB-BLK", on: "2026-11-02", qty: 80, lead: 14 },
      { sku: "SLC-TRK-BLK-M", on: "2026-08-01", qty: 40, lead: 15 }, { sku: "SLC-TRK-BLK-M", on: "2026-10-05", qty: 50, lead: 14 }, { sku: "SLC-TRK-BLK-M", on: "2026-11-10", qty: 30, lead: 14 },
      { sku: "SLC-TRK-BLK-L", on: "2026-07-20", qty: 50, lead: 15 }, { sku: "SLC-TRK-BLK-L", on: "2026-08-25", qty: 40, lead: 16 },
      { sku: "SLC-TRK-TEL-M", on: "2026-08-15", qty: 40, lead: 14 }, { sku: "SLC-TRK-TEL-M", on: "2026-10-10", qty: 40, lead: 14 },
      { sku: "SLC-BNE-GRY", on: "2026-10-01", qty: 80, lead: 21 }, { sku: "SLC-BNE-MRN", on: "2026-10-01", qty: 50, lead: 22 },
    ],
    pins: [
      { pin: "400050", weight: 22, rto: 0.04, days: 2 }, { pin: "400001", weight: 15, rto: 0.05, days: 2 }, { pin: "400070", weight: 9, rto: 0.05, days: 2 },
      { pin: "400612", weight: 10, rto: 0.03, days: 3 }, { pin: "401404", weight: 3, rto: 0.1, days: 4 }, { pin: "500001", weight: 9, rto: 0.08, days: 3 },
      { pin: "560103", weight: 7, rto: 0.07, days: 3 }, { pin: "344001", weight: 8, rto: 0.35, days: 8 }, { pin: "344022", weight: 5, rto: 0.4, days: 9 },
      { pin: "345001", weight: 2, rto: 0.15, days: 9 },
    ],
    extraInquiries: [
      ...["2026-10-02", "2026-10-19", "2026-11-03", "2026-11-14", "2026-11-22", "2026-11-29", "2026-12-04", "2026-12-09"].map((date, i) => ({ date, channel: "whatsapp" as const, customer: `C-BKT-${i}`, topic: "new_design" as const, sku: null, design_requested: "bucket hat", text: "Do you make bucket hats?", outcome: "no_reply" as const })),
      ...["2026-11-08", "2026-11-26", "2026-12-06"].map((date, i) => ({ date, channel: "instagram_dm" as const, customer: `C-CRD-${i}`, topic: "new_design" as const, sku: null, design_requested: "corduroy cap", text: "Any corduroy caps coming?", outcome: "no_reply" as const })),
      ...["2026-09-12", "2026-10-07", "2026-10-30", "2026-11-11", "2026-11-19", "2026-11-28", "2026-12-03", "2026-12-08"].map((date, i) => ({ date, channel: "whatsapp" as const, customer: `C-FIT-${i}`, topic: "size_fit" as const, sku: "SLC-WEB-BLK", design_requested: null, text: i % 2 ? "Will the spider cap fit a big head? Is it adjustable?" : "What is the head size for the Webcode cap?", outcome: "answered" as const })),
      ...["2026-10-11", "2026-11-17", "2026-12-01"].map((date, i) => ({ date, channel: "whatsapp" as const, customer: `C-MAT-${i}`, topic: "material" as const, sku: "SLC-TRK-BLK-M", design_requested: null, text: "Is the trucker cap mesh breathable / what material?", outcome: "answered" as const })),
      ...["2026-11-20", "2026-12-05"].map((date, i) => ({ date, channel: "whatsapp" as const, customer: `C-DNM-${i}`, topic: "size_fit" as const, sku: "SLC-DNM-LGT", design_requested: null, text: "Does the denim cap fade after washing?", outcome: "answered" as const })),
    ],
    searchTerms: [
      { term: "trucker", skus: ["SLC-TRK-BLK-M", "SLC-TRK-BLK-L", "SLC-TRK-TEL-M"], perUnitDemand: 0.6 },
      { term: "black trucker l", skus: ["SLC-TRK-BLK-L"], perUnitDemand: 0.25 },
      { term: "olive cap", skus: ["SLC-CLS-OLV"], perUnitDemand: 0.3 },
      { term: "spider cap", skus: ["SLC-WEB-BLK"], perUnitDemand: 0.5 },
      { term: "bucket hat", skus: [], perUnitDemand: 0.5 },
    ],
    returnRate: { "SLC-WEB-BLK": 0.06, "SLC-TRK-BLK-M": 0.07, "SLC-DNM-LGT": 0.09 },
  });
}

export function kumaonKnits(): MerchantData {
  const designs: Design[] = [
    { id: "shawl", name: "Kumaoni Wool Shawl", construction: "handwoven shawl", material: "merino wool", tier: "premium", page: capPage(0, false, "absent", false, 0), supplier: "SUP-ALMORA" },
    { id: "muffler", name: "Ribbed Muffler", construction: "knitted muffler", material: "acrylic wool blend", tier: "value", page: capPage(0, false, "absent", false, 0), supplier: "SUP-ALMORA" },
  ];
  const colourways: Colourway[] = [
    { sku: "KK-SHL-RST", design: "shawl", colour: "Rust", cost: 1400, launched: "2025-10-01", visual: ["handwoven", "earth-tone"] },
    { sku: "KK-SHL-GRY", design: "shawl", colour: "Grey", cost: 1400, launched: "2025-10-01", visual: ["handwoven", "neutral"] },
    { sku: "KK-MUF-NVY", design: "muffler", colour: "Navy", cost: 180, launched: "2025-10-01", visual: ["ribbed", "dark"] },
  ];
  return simulate({
    id: "kumaon-knits", label: "Kumaon Knits", category: "knitwear", seed: 7041,
    description: "Fictional knitwear shop with Threadflo only: no storefront, courier, payments or messaging connected. Synthetic records only.",
    integrations: ["threadflo"], designs, colourways,
    suppliers: [{ id: "SUP-ALMORA", name: "Almora weavers (synthetic)", quoted_lead_days: 30 }],
    plans: [
      { sku: "KK-SHL-RST", base: 0.9, season: "winter", elasticity: 0.8, online: 0, inquireOnStockout: 0 },
      { sku: "KK-SHL-GRY", base: 0.7, season: "winter", elasticity: 0.8, online: 0, inquireOnStockout: 0 },
      { sku: "KK-MUF-NVY", base: 2.0, season: "winter", elasticity: 1.0, online: 0, inquireOnStockout: 0 },
    ],
    prices: [{ sku: "KK-SHL-RST", from: "2025-01-01", price: 3200, mrp: 3200 }, { sku: "KK-SHL-GRY", from: "2025-01-01", price: 3200, mrp: 3200 }, { sku: "KK-MUF-NVY", from: "2025-01-01", price: 449, mrp: 449 }],
    promotions: [],
    initial: { "KK-SHL-RST": { qty: 40, received: "2025-11-01" }, "KK-SHL-GRY": { qty: 35, received: "2025-11-01" }, "KK-MUF-NVY": { qty: 60, received: "2025-11-01" } },
    orders: [{ sku: "KK-MUF-NVY", on: "2026-09-20", qty: 90, lead: 34 }, { sku: "KK-MUF-NVY", on: "2026-10-25", qty: 60, lead: 33 }, { sku: "KK-SHL-RST", on: "2026-10-10", qty: 25, lead: 41 }, { sku: "KK-SHL-GRY", on: "2026-10-15", qty: 30, lead: 35 }],
    pins: [{ pin: "263601", weight: 1, rto: 0, days: 0 }],
    extraInquiries: [], searchTerms: [], returnRate: {},
  });
}
