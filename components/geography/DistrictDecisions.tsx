import { Badge } from "@/components/threadflo/ui";
import type { advertisingPlan, assortmentSignals, expansionCandidates, shippingRisk } from "@/lib/geography/opportunity";

export type V3Demo = {
  generatedFrom: {
    mode: string;
    nfhs5: { districts: number };
    lights: { districts: number; years: string };
    places: { districts: number; source: string } | null;
    calendar: { events: number; source: string };
    orders: string;
    courier: { data: string; rows: number; shipments: number; replayedRows: number; superseded: number; conflictingFinalStatus: number; personalColumnsIgnored: string[]; rejected: { row: number; reason: string }[] };
  };
  coverage: { orders: number; placedOrders: number; shipments: number; placedShipments: number; unplaced: { pin: string; orders: number; shipments: number; reason: string }[] };
  decisions: {
    regionalAdvertising: ReturnType<typeof advertisingPlan>;
    assortment: ReturnType<typeof assortmentSignals>;
    shippingRisk: ReturnType<typeof shippingRisk>;
    marketExpansion: ReturnType<typeof expansionCandidates>;
  };
};

const pct = (x: number | null | undefined) => (x === null || x === undefined ? "–" : `${Math.round(x * 100)}%`);
const title = (s: string) => s.toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());
const tone = (c: string) => (c === "high" || c === "normal" || c === "comparison" ? "healthy" : c === "none" || c === "review" ? "urgent" : "watch") as "healthy" | "watch" | "urgent";
const ACTION: Record<string, string> = { test: "Test here", comparison: "Comparison area", hold: "No change", wait: "Too few orders" };
const TIER: Record<string, string> = { review: "Review", watch: "Watch", normal: "Normal", too_few: "Too few" };

export function DistrictDecisions({ demo }: { demo: V3Demo }) {
  const { decisions: d, coverage: c, generatedFrom: g } = demo;
  return <>
    <h2 style={{ marginTop: 24 }}>District decisions</h2>
    <p className="tf-meta">Four uses of district evidence, from {g.orders.toLowerCase()} and a {g.courier.data.toLowerCase()}. Readings and hypotheses to test, not forecasts. Area statistics describe districts, never the people in them.</p>

    <div className="tf-card" data-testid="geo-v3-coverage">
      <p className="tf-eyebrow">Inputs and coverage</p>
      <p className="tf-meta">{c.placedOrders} of {c.orders} orders and {c.placedShipments} of {c.shipments} shipments placed in one district. {c.unplaced.map((u) => `PIN ${u.pin}: ${u.reason.replace(/^PIN /, "")}`).join("; ")}.</p>
      <p className="tf-meta">Courier export: {g.courier.rows} rows, {g.courier.shipments} shipments. {g.courier.replayedRows} replayed rows and {g.courier.superseded} superseded statuses collapsed; {g.courier.rejected.length} rows rejected. Ignored as possibly personal: {g.courier.personalColumnsIgnored.join(", ") || "none"}.</p>
      <p className="tf-meta">Public: NFHS-5 (2019-21) for {g.nfhs5.districts} districts · night lights {g.lights.years} · {g.places ? g.places.source : "no place counts"} · HCES 2023-24 state spending · {g.calendar.source}.</p>
    </div>

    <div className="tf-card" data-testid="geo-v3-advertising">
      <p className="tf-eyebrow">1 · Where to test regional advertising</p>
      {d.regionalAdvertising.map((a) => <div key={a.key} style={{ marginBottom: 10 }}>
        <p><strong>{title(a.label)}</strong> <Badge tone={a.action === "test" ? "watch" : tone(a.action)}>{ACTION[a.action]}</Badge> <Badge tone={tone(a.confidence)}>{a.confidence} join</Badge></p>
        <p className="tf-meta">{a.reading} {a.observedOrders} orders vs about {Math.round(a.expectedAtAverage)} at the merchant&#39;s average.</p>
        {a.evidence.slice(1).map((e) => <p key={e} className="tf-meta">· {e}</p>)}
      </div>)}
    </div>

    <div className="tf-card" data-testid="geo-v3-assortment">
      <p className="tf-eyebrow">2 · What to stock where</p>
      {d.assortment.map((a) => <div key={a.key} style={{ marginBottom: 8 }}>
        <p><strong>{title(a.label)}</strong> <span className="tf-meta">{a.units} units</span></p>
        <p className="tf-meta">{a.reading}</p>
        {a.signals.length ? a.context.map((x) => <p key={x} className="tf-meta" style={{ overflowWrap: "anywhere" }}>· {x}</p>) : null}
      </div>)}
    </div>

    <div className="tf-card" data-testid="geo-v3-shipping">
      <p className="tf-eyebrow">3 · Shipping risk</p>
      <p className="tf-meta">Overall return to origin {pct(d.shippingRisk.overall.rto)} of {d.shippingRisk.overall.completed} completed shipments; COD {pct(d.shippingRisk.overall.codRto)}.</p>
      {d.shippingRisk.areas.map((a) => <div key={a.key} style={{ marginBottom: 10 }}>
        <p><strong>{title(a.label)}</strong> <Badge tone={tone(a.tier)}>{TIER[a.tier]}</Badge></p>
        {a.reasons.slice(0, a.tier === "review" ? 6 : 2).map((r) => <p key={r} className="tf-meta">· {r}</p>)}
        {a.courierNote && a.tier === "review" ? <p className="tf-meta">· {a.courierNote}</p> : null}
      </div>)}
    </div>

    <div className="tf-card" data-testid="geo-v3-expansion">
      <p className="tf-eyebrow">4 · Where to look next</p>
      <p className="tf-meta">Districts not yet reached that resemble {d.marketExpansion.anchors.map(title).join(", ")} on public indicators (households, night-light intensity, clean cooking fuel, women&#39;s schooling, apparel stores per household).{d.marketExpansion.excludedAnchors.length ? ` Not used as a model: ${d.marketExpansion.excludedAnchors.map((x) => `${title(x.label)} (${x.reason})`).join("; ")}.` : ""}</p>
      {d.marketExpansion.candidates.map((x) => <p key={x.key}>
        <strong>{title(x.label)}</strong> <span className="tf-meta">resembles {title(x.resembles ?? "")} · distance {x.distance} over {x.indicatorsCompared} indicators</span> <Badge tone={tone(x.confidence)}>{x.confidence}</Badge>
      </p>)}
    </div>
  </>;
}
