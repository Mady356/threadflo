"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Alert, Badge, Button, Empty, Screen, Sheet } from "@/components/threadflo/ui";
import { optionText, reasonText } from "@/lib/integrations/shopify/reason-text";
import type { AuthorityRow, CandidateView, Review, ReviewItem, Section } from "@/lib/integrations/shopify/variant-review";
import "./shopify-variants.css";

type Colourway = { id: string; design: string; colour: string | null; size: string | null; sku: string | null };
type State = { accounts: string[]; account: string | null; review: Review | null; authority: AuthorityRow[]; catalogue?: Colourway[] };
type Decision = { variant: string; action: "confirm" | "reject" | "unlink"; product?: string; fingerprint: string; revision: number };
type Result = { applied: number; results: Array<{ variant: string; outcome: string }> };

const ENDPOINT = "/api/integrations/shopify/variant-mappings";
/** Decisions sent in one save. The server reads 64 KB at a time, which is about 300 of them. */
const PART = 200;
/** How many cards a section draws until it is asked for more. A phone cannot draw a shop's thousands at once. */
const SHOWN = 50;
const TITLES: Record<Section, string> = {
  ready: "Ready to confirm", check: "Check these", ambiguous: "More than one possible match", mismatch: "No match",
  changed: "Changed in Shopify", deleted: "Removed from Shopify", confirmed: "Confirmed", rejected: "Not Threadflo items",
};
const HELP: Partial<Record<Section, string>> = {
  ready: "Design, colour, size and SKU all agree. Shopify stock is not used for these until you confirm.",
  check: "One match was found, but not every detail could be compared.",
  ambiguous: "Choose the right Threadflo item, or mark it as not a Threadflo item.",
  mismatch: "No Threadflo item fits. Choose one, or mark it as not a Threadflo item.",
  changed: "Colour, size, SKU or stock item changed in Shopify after your decision. Shopify stock is paused for these until you check them.",
  deleted: "Shopify no longer has these. Their Shopify stock is no longer used.",
};
const OUTCOME: Record<string, string> = {
  changed_since_shown: "Shopify changed this after the screen loaded. Check it again.",
  decided_elsewhere: "Someone else decided this a moment ago. Check it again.",
  colourway_already_mapped: "That Threadflo item is already linked to another Shopify variant.",
  not_an_active_colourway: "That Threadflo item is archived or no longer available.",
  variant_deleted_in_shopify: "Shopify no longer has this variant.",
  unknown_variant: "Shopify no longer reports this variant.",
};
const ACTION_TEXT: Record<string, string> = {
  confirm: "Confirmed", reconfirm: "Confirmed again", remap: "Linked to another item", reject: "Marked not a Threadflo item", unlink: "Decision undone",
  shopify_changed: "Changed in Shopify", shopify_renamed: "Renamed in Shopify", shopify_deleted: "Removed from Shopify", shopify_restored: "Back in Shopify",
};

const describe = (c: { design: string; colour: string | null; size: string | null }) => [c.design, c.colour, c.size].filter(Boolean).join(" · ");
const shopifyLine = (i: ReviewItem) => [optionText(i.options), i.sku ? `SKU ${i.sku}` : "No SKU"].filter(Boolean).join(" · ");
const shortAccount = (a: string) => a.replace(/^gid:\/\/shopify\/Shop\//, "Shop ");
const when = (at: string) => new Date(at).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

export function ShopifyVariantReview({ initial = null }: { initial?: State | null } = {}) {
  const [state, setState] = useState<State | null>(initial);
  const [account, setAccount] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [picking, setPicking] = useState<ReviewItem | null>(null);
  const [shown, setShown] = useState<Partial<Record<Section, number>>>({});
  const [progress, setProgress] = useState<{ saved: number; of: number } | null>(null);
  // A save that did not get an answer keeps its operation id, so retrying it can never apply twice.
  const pending = useRef<{ operationId: string; account: string; items: Decision[] } | null>(null);

  const load = useCallback(async (shop: string | null) => {
    const res = await fetch(`${ENDPOINT}${shop ? `?account=${encodeURIComponent(shop)}` : ""}`, { cache: "no-store" });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) { setError(body.error ?? "Shopify variants could not be loaded. Retry."); return; }
    setState(body as State); setAccount((body as State).account);
  }, []);
  useEffect(() => { void load(null); }, [load]);

  /** Sends what is pending. True when it was saved. `first` and `last` say where it stands among several saves made by one tap. */
  const deliver = async (first = true, last = true) => {
    if (!pending.current) return true;
    setBusy(true); setError(null);
    try {
      const res = await fetch(ENDPOINT, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ kind: "decide", ...pending.current }) });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (res.status >= 500) { setError((body.error ?? "Not saved yet.") + " Tap retry; it will not be saved twice."); return false; }
        pending.current = null; setError(body.error ?? "Not saved."); await load(account); return false;
      }
      pending.current = null;
      const next: Record<string, string> = {};
      for (const r of (body as Result).results) if (OUTCOME[r.outcome]) next[r.variant] = OUTCOME[r.outcome];
      setNotes(was => first ? next : { ...was, ...next });
      if (last) await load(account);
      return true;
    } catch {
      setError("No answer from Threadflo. Tap retry; it will not be saved twice."); return false;
    } finally { setBusy(false); }
  };
  /** A save that got no answer is finished first, so a new choice is never dropped in its place. */
  const send = async (items: Decision[], first = true, last = true) => {
    if (!state?.account || !(await deliver(first, false))) return false;
    pending.current = { operationId: crypto.randomUUID(), account: state.account, items };
    return deliver(first, last);
  };
  /** One tap for every match that agrees on all counts, in as many saves as it takes. It stops at the first that is not saved. */
  const confirmReady = async (items: Decision[]) => {
    for (let done = 0; done < items.length; done += PART) {
      setProgress({ saved: done, of: items.length });
      if (!(await send(items.slice(done, done + PART), !done, done + PART >= items.length))) break;
    }
    setProgress(null);
  };
  const decision = (i: ReviewItem, action: Decision["action"], product?: string): Decision =>
    ({ variant: i.variant, action, ...(product ? { product } : {}), fingerprint: i.fingerprint, revision: i.revision });

  const setOwner = async (source: "threadflo" | "shopify", fallback: boolean) => {
    setBusy(true); setError(null);
    try {
      const res = await fetch(ENDPOINT, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ kind: "authority", source, account: state?.account, fallback }) });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) setError(body.error ?? "Not saved.");
      await load(account);
    } finally { setBusy(false); }
  };

  const review = state?.review ?? null;
  const groups = useMemo(() => {
    const out = new Map<Section, ReviewItem[]>();
    for (const i of review?.items ?? []) out.set(i.section, [...(out.get(i.section) ?? []), i]);
    return out;
  }, [review]);
  const ready = groups.get("ready") ?? [];
  const owner = state?.authority.find(a => a.role === "primary" && !a.location);
  const fallback = state?.authority.some(a => a.role === "approved_fallback" && !a.location) ?? false;
  const shopifyOwns = owner?.source === "provider_account" && owner.account === state?.account;

  const cards = (section: Section, items: ReviewItem[]) => {
    const count = shown[section] ?? SHOWN, left = items.length - count;
    return <>
      {items.slice(0, count).map(i => <Card key={i.variant} item={i} note={notes[i.variant]} busy={busy} onDecide={(a, p) => void send([decision(i, a, p)])} onPick={() => setPicking(i)} />)}
      {left > 0 && <Button onClick={() => setShown(was => ({ ...was, [section]: count + SHOWN }))}>Show more ({left.toLocaleString("en-IN")} left)</Button>}
    </>;
  };

  if (!state) return <Screen title="Shopify variants" back="/more/integrations/shopify" detail>{error ? <Alert title="Not loaded" tone="urgent">{error}<Button onClick={() => void load(null)}>Retry</Button></Alert> : <p role="status">Loading Shopify variants…</p>}</Screen>;
  if (!review) return <Screen title="Shopify variants" back="/more/integrations/shopify" detail><Empty title="No Shopify variants yet">When your Shopify shop is synced, its variants appear here for you to confirm.</Empty></Screen>;

  return (
    <Screen title="Shopify variants" back="/more/integrations/shopify" detail className="sv-screen"
      footer={ready.length ? <Button variant="primary" loading={busy || progress !== null} onClick={() => void confirmReady(ready.map(i => decision(i, "confirm", i.suggestion!)))}>{progress?.saved ? `Confirming… ${progress.saved.toLocaleString("en-IN")} of ${progress.of.toLocaleString("en-IN")} saved` : `Confirm ${ready.length.toLocaleString("en-IN")} ${ready.length === 1 ? "match" : "matches"}`}</Button> : undefined}>
      {state.accounts.length > 1 && (
        <label className="sv-shop">Shop
          <select value={account ?? ""} onChange={e => { setNotes({}); pending.current = null; void load(e.target.value); }}>
            {state.accounts.map(a => <option key={a} value={a}>{shortAccount(a)}</option>)}
          </select>
        </label>
      )}
      {error && <Alert title="Not saved" tone="urgent">{error}{pending.current && <Button onClick={() => void deliver()} loading={busy}>Retry</Button>}</Alert>}

      <section className="sv-owner" aria-label="Who counts stock">
        <h2 className="sv-label">Who counts stock</h2>
        <p>{shopifyOwns ? `Shopify counts stock for confirmed items${fallback ? "; Threadflo is used while Shopify is disconnected" : ""}.` : "Threadflo counts stock. Shopify quantities are shown beside it for checking."}</p>
        <div className="sv-actions">
          <Button variant={shopifyOwns ? "secondary" : "primary"} disabled={busy || !shopifyOwns} onClick={() => void setOwner("threadflo", false)}>Threadflo</Button>
          <Button variant={shopifyOwns ? "primary" : "secondary"} disabled={busy || (shopifyOwns && fallback)} onClick={() => void setOwner("shopify", true)}>Shopify</Button>
        </div>
      </section>

      <p className="sv-summary" role="status">{review.counts.confirmed} confirmed · {review.items.length - review.counts.confirmed - review.counts.rejected - review.counts.deleted} to check</p>

      {(["ready", "check", "ambiguous", "mismatch", "changed", "deleted"] as Section[]).map(section => {
        const items = groups.get(section);
        if (!items?.length) return null;
        return (
          <section key={section} className={`sv-section sv-${section}`} aria-label={TITLES[section]}>
            <h2 className="sv-label">{TITLES[section]} <span>{items.length}</span></h2>
            {HELP[section] && <p className="sv-help">{HELP[section]}</p>}
            {cards(section, items)}
          </section>
        );
      })}

      {(["confirmed", "rejected"] as Section[]).map(section => {
        const items = groups.get(section);
        if (!items?.length) return null;
        return (
          <details key={section} className="sv-section sv-done">
            <summary className="sv-label">{TITLES[section]} <span>{items.length}</span></summary>
            {cards(section, items)}
          </details>
        );
      })}

      {picking && (
        <Picker item={picking} catalogue={state.catalogue ?? []} onClose={() => setPicking(null)}
          onChoose={id => { const i = picking; setPicking(null); void send([decision(i, "confirm", id)]); }} />
      )}
    </Screen>
  );
}

function Card({ item, note, busy, onDecide, onPick }: { item: ReviewItem; note?: string; busy: boolean; onDecide: (a: Decision["action"], product?: string) => void; onPick: () => void }) {
  const target: CandidateView | undefined = item.candidates.find(c => c.id === (item.suggestion ?? item.current));
  const open = !["confirmed", "rejected", "deleted"].includes(item.section);
  return (
    <article className="sv-card" aria-label={item.productTitle ?? "Shopify variant"}>
      <div className="sv-pair">
        <div><span className="sv-side">Shopify</span><strong>{item.productTitle ?? "Untitled product"}</strong><span className="sv-meta">{shopifyLine(item)}</span></div>
        <div>
          <span className="sv-side">Threadflo</span>
          {target ? <><strong>{describe(target)}</strong><span className="sv-meta">{target.sku ?? ""}</span></>
            : item.section === "ambiguous" ? <span className="sv-meta">{item.candidates.length} possible items</span>
            : <span className="sv-meta">{item.section === "rejected" ? "Not a Threadflo item" : "No match"}</span>}
        </div>
      </div>
      <p className="sv-reason">
        {item.confidence === "high" && <Badge tone="healthy">High confidence</Badge>}
        {item.renamed && <Badge>Renamed in Shopify</Badge>}
        {reasonText(item.reasons[0])}
      </p>
      {item.change && item.section === "changed" && <p className="sv-meta">Was {optionText((item.change.before as { options?: Record<string, string> }).options ?? {}) || "no options"} · now {optionText((item.change.after as { options?: Record<string, string> }).options ?? {}) || "no options"}</p>}
      {note && <p className="sv-note" role="alert">{note}</p>}
      {item.section === "ambiguous" && (
        <div className="sv-choices">
          {item.candidates.map(c => <Button key={c.id} disabled={busy} onClick={() => onDecide("confirm", c.id)}>{describe(c)}{c.sku ? ` · ${c.sku}` : ""}</Button>)}
        </div>
      )}
      <div className="sv-actions">
        {open && target && item.section !== "mismatch" && <Button variant="primary" disabled={busy} onClick={() => onDecide("confirm", target.id)}>Confirm</Button>}
        {item.section !== "deleted" && <Button disabled={busy} onClick={onPick}>{item.section === "confirmed" ? "Change item" : "Choose item"}</Button>}
        {open && <Button disabled={busy} onClick={() => onDecide("reject")}>Not a Threadflo item</Button>}
        {(item.section === "confirmed" || item.section === "rejected" || item.section === "deleted" || item.current) && item.revision > 0 && <Button variant="contextual" disabled={busy} onClick={() => onDecide("unlink")}>Undo decision</Button>}
      </div>
      {item.history.length > 0 && (
        <details className="sv-history"><summary>History</summary>
          <ol>{item.history.map(e => <li key={e.id}>{ACTION_TEXT[e.action] ?? e.action} · {when(e.at)}</li>)}</ol>
        </details>
      )}
    </article>
  );
}

function Picker({ item, catalogue, onClose, onChoose }: { item: ReviewItem; catalogue: Colourway[]; onClose: () => void; onChoose: (id: string) => void }) {
  const [q, setQ] = useState(item.productTitle ?? "");
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const list = catalogue.filter(c => words.every(w => `${c.design} ${c.colour ?? ""} ${c.size ?? ""} ${c.sku ?? ""}`.toLowerCase().includes(w))).slice(0, 40);
  return (
    <Sheet title="Choose Threadflo item" onClose={onClose}>
      <p className="sv-meta">For Shopify: {item.productTitle ?? "Untitled"} · {shopifyLine(item)}</p>
      <input className="sv-search" type="search" value={q} onChange={e => setQ(e.target.value)} placeholder="Design, colour, size or SKU" aria-label="Search Threadflo items" />
      {list.length ? list.map(c => <button type="button" key={c.id} className="sv-option" onClick={() => onChoose(c.id)}><strong>{describe(c)}</strong><span className="sv-meta">{c.sku ?? ""}</span></button>)
        : <p className="sv-meta">No Threadflo item matches “{q}”.</p>}
    </Sheet>
  );
}
