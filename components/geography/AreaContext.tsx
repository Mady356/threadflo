import { Badge } from "@/components/threadflo/ui";
import type { AreaProfile } from "@/lib/geography/context";
import type { advertisingTestCandidates, researchPriority, returnToOriginReview, variantPreference } from "@/lib/geography/investigate";

export type ContextDemo = {
  generatedFrom: { directory: { title: string; provenance: string }; census: { title: string; provenance: string; verification?: string }; weather: { source: string; window: string }; activity: string };
  profiles: AreaProfile[];
  coverage: { orders: number; joinedOrders: number; highConfidenceOrders: number; unjoined: { pin: string; orders: number; reason: string }[] };
  investigations: {
    advertisingTests: ReturnType<typeof advertisingTestCandidates>;
    regionalPreference: ReturnType<typeof variantPreference>;
    returnsToOrigin: ReturnType<typeof returnToOriginReview>;
    furtherResearch: ReturnType<typeof researchPriority>;
  };
};

const MONTHS = ["J", "F", "M", "A", "M", "J", "J", "A", "S", "O", "N", "D"];
const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const pct = (x: number | null | undefined) => (x === null || x === undefined ? "–" : `${Math.round(x * 100)}%`);
const tone = (c: string) => (c === "high" ? "healthy" : c === "none" ? "urgent" : "watch") as "healthy" | "watch" | "urgent";
const title = (s: string) => s.toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());

function Rain({ months }: { months: NonNullable<AreaProfile["climate"]>["value"]["months"] }) {
  const max = Math.max(...months.map((m) => m.rainMm ?? 0), 1);
  return <div aria-label="Monthly rainfall" style={{ display: "flex", alignItems: "flex-end", gap: 3, height: 48, marginTop: 6 }}>
    {months.map((m) => <div key={m.month} title={`${m.rainMm ?? "?"} mm, max ${m.tmaxC ?? "?"} °C`} style={{ flex: 1, textAlign: "center", fontSize: 10 }}>
      <div style={{ height: Math.max(2, ((m.rainMm ?? 0) / max) * 36), background: "var(--tf-accent, #4a6fa5)", borderRadius: 2, opacity: m.rainMm === null ? 0.2 : 0.8 }} />
      {MONTHS[m.month - 1]}
    </div>)}
  </div>;
}

export function AreaContext({ demo }: { demo: ContextDemo }) {
  const { coverage, investigations: inv } = demo;
  return <>
    <h2 style={{ marginTop: 24 }}>Area context</h2>
    <p className="tf-meta">Public area statistics beside {demo.generatedFrom.activity.toLowerCase()}. Area figures describe places, never individual customers.</p>
    <div className="tf-card" data-testid="geo-context-sources">
      <p className="tf-eyebrow">Sources</p>
      <p className="tf-meta">Census: {demo.generatedFrom.census.title} <Badge tone="watch">{demo.generatedFrom.census.provenance}</Badge></p>
      {demo.generatedFrom.census.verification ? <p className="tf-meta" style={{ overflowWrap: "anywhere" }}>{demo.generatedFrom.census.verification}</p> : null}
      <p className="tf-meta">Weather: {demo.generatedFrom.weather.source}, {demo.generatedFrom.weather.window}</p>
      <p className="tf-meta">PIN directory: {demo.generatedFrom.directory.title} <Badge tone="watch">{demo.generatedFrom.directory.provenance}</Badge></p>
    </div>

    {demo.profiles.map((p) => <div className="tf-card" key={p.area.label} data-testid="geo-profile">
      <p className="tf-eyebrow">{title(p.area.label)}</p>
      <p className="tf-meta">{p.postal.value.pins} PINs · {p.postal.value.offices} post offices</p>
      {p.demographics ? <p>
        <strong>{p.demographics.value.households.toLocaleString("en-IN")}</strong> households in 2011 · {p.demographics.value.densityPerSqKm?.toLocaleString("en-IN") ?? "–"} people/km² · urban {pct(p.demographics.value.urbanShare)} · literacy {pct(p.demographics.value.literacyRate)} <Badge tone={tone(p.demographics.confidence)}>{p.demographics.join.split(" (")[0]}</Badge>
      </p> : <p>No 2011 census match.</p>}
      {p.householdAssets ? <p className="tf-meta">2011 households with TV {pct(p.householdAssets.value.television)} · computer with internet {pct(p.householdAssets.value.computerWithInternet)} · two-wheeler {pct(p.householdAssets.value.twoWheeler)} · car {pct(p.householdAssets.value.carJeepVan)}</p> : null}
      {p.climate ? <>
        <p className="tf-meta">Weather {p.climate.vintage}: {p.climate.value.station} ({p.climate.value.distanceKm} km) · about {p.climate.value.annualRainMm ?? "?"} mm a year · hottest month {p.climate.value.hottestMonth ? MONTH_NAMES[p.climate.value.hottestMonth - 1] : "?"} <Badge tone={tone(p.climate.confidence)}>{p.climate.confidence}</Badge></p>
        <Rain months={p.climate.value.months} />
      </> : null}
      {p.limitations.length ? <details><summary className="tf-meta">{p.limitations.length} limitations</summary>{p.limitations.map((l) => <p key={l} className="tf-meta">{l}</p>)}</details> : null}
    </div>)}

    <div className="tf-card" data-testid="geo-context-coverage">
      <p className="tf-eyebrow">Join coverage</p>
      <p><strong>{coverage.joinedOrders} of {coverage.orders}</strong> orders reach a 2011 district; {coverage.highConfidenceOrders} with high confidence.</p>
      {coverage.unjoined.map((u) => <p key={u.pin} className="tf-meta">{u.pin} · {u.orders} orders · {u.reason}</p>)}
    </div>

    <div className="tf-card" data-testid="geo-ad-tests">
      <p className="tf-eyebrow">Where to test advertising</p>
      <p className="tf-meta">Orders per 100,000 households (2011), against this merchant&rsquo;s own average. A reading, not a demand estimate.</p>
      {inv.advertisingTests.map((a) => <p key={a.key}><strong>{title(a.label)}</strong> · {a.observedOrders} orders · index {a.reachIndex.estimate} ({a.reachIndex.low}–{a.reachIndex.high}) · {a.reading}{a.suggestion ? <span className="tf-meta"> · {a.suggestion}</span> : null}</p>)}
    </div>

    <div className="tf-card" data-testid="geo-preference">
      <p className="tf-eyebrow">Do preferences differ? Beige share of units</p>
      {inv.regionalPreference.map((v) => <p key={v.key}>{title(v.label)} · {v.units} units · {v.share ? `${pct(v.share.estimate)} (${pct(v.share.low)}–${pct(v.share.high)})` : "–"} vs {pct(v.restShare?.estimate)} elsewhere · {v.reading}</p>)}
    </div>

    <div className="tf-card" data-testid="geo-rto">
      <p className="tf-eyebrow">Returns to origin · overall {pct(inv.returnsToOrigin.overall?.estimate)}</p>
      {inv.returnsToOrigin.areas.map((r) => <p key={r.key}>{title(r.label)} · {r.returnedToOrigin}/{r.shipped} · {r.rate ? `${pct(r.rate.estimate)} (${pct(r.rate.low)}–${pct(r.rate.high)})` : "–"} · {r.reading}</p>)}
    </div>

    <div className="tf-card" data-testid="geo-research">
      <p className="tf-eyebrow">Where to research next</p>
      <p className="tf-meta">Large 2011 household base with TV ownership, where this merchant has few orders. Every input is shown.</p>
      {inv.furtherResearch.map((r) => <p key={r.key}>{title(r.label)} · score {r.score} · {r.addressableHouseholds2011.toLocaleString("en-IN")} households with TV · {r.ordersPer100kHouseholds} orders per 100k · <span className="tf-meta">{r.caveat}</span></p>)}
    </div>
  </>;
}
