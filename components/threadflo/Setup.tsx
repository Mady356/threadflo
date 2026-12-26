"use client";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useWorkspaceBootstrap } from "@/lib/workspace-bootstrap";
import { RECORDS_TODAY, STOCK_CHOICES, type RecordsToday, type StockChoice } from "@/lib/onboarding/setup";
import { gstSetupOn } from "@/lib/tax/item-gst-switch";
import { gstStates } from "@/lib/tax/states";
import type { BusinessProfile } from "@/lib/threadflo/business-details";
import { HomeHeader } from "./foundation";
import { MoreFooter } from "./MoreSurface";
import { ActionLink, Alert, Button, DirectoryRecord, Sheet } from "./ui";
import { useBusinessSetup } from "./useBusinessSetup";
import "@/components/auth/start.css";
import "./more.css";
import "./team.css";

const day = (value: string) => new Date(value).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "Asia/Kolkata" });
const people = (count: number, what: string) => `${count} ${what}`;

/** One screen, in any order. Every row but Items opens a screen the app already has. Figma page 90, O1 and O2. */
export function Setup() {
  const { allowed, facts, error, load } = useBusinessSetup(), boot = useWorkspaceBootstrap(), router = useRouter();
  const entity = boot.data?.activeEntityId || "";
  const [profile, setProfile] = useState<BusinessProfile | null>(null);
  const [choosing, setChoosing] = useState(false);
  const [busy, setBusy] = useState(false), [problem, setProblem] = useState("");
  useEffect(() => {
    if (!entity || !allowed) return;
    const controller = new AbortController();
    // Left out when it cannot be read: the row still opens Business details, which says why.
    void fetch(`/api/workspace/business-details?${new URLSearchParams({ entity })}`, { cache: "no-store", signal: controller.signal })
      .then(async (response) => { if (response.ok) setProfile((await response.json()).profile); }).catch(() => undefined);
    return () => controller.abort();
  }, [allowed, entity]);

  const places = (boot.data?.locations || []).filter((row) => row.company_entity_id === entity && !["external_party", "transit"].includes(row.location_type || ""));
  const setup = facts?.setup, choice = STOCK_CHOICES.find((item) => item.value === setup?.stock_choice);
  const details = !profile || profile.gstStatus === "Not set" ? null
    : [profile.gstStatus === "Registered" ? `GSTIN ${profile.gstin}` : "Not registered for GST", gstStates[profile.state]].filter(Boolean).join(" · ");
  const others = facts ? facts.people - 1 : 0;
  const team = !facts ? "" : [facts.asking ? people(facts.asking, "asking to join") : "", others > 0 ? people(others, "joined") : "", facts.waiting ? people(facts.waiting, "waiting") : ""].filter(Boolean).join(" · ") || "Only you so far";

  async function finish() {
    setBusy(true); setProblem("");
    try {
      const response = await fetch("/api/workspace/setup", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "finish" }) });
      if (!response.ok) throw Error((await response.json().catch(() => ({}))).error || "Could not save that. Try again.");
      router.push("/more");
    } catch (reason) { setProblem((reason as Error).message); setBusy(false); }
  }

  if (!allowed) return <section className="more-screen tf-setup-screen"><HomeHeader title="Set up" /><div className="more-body">
    {boot.data ? <Alert title="Only an owner or someone with full access can set up the business." /> : <p role="status">Opening…</p>}
    {boot.data ? <ActionLink href="/">Open threadflo</ActionLink> : null}
  </div></section>;

  return <section className="more-screen tf-setup-screen" data-figma-node="3173:2571">
    <HomeHeader title={boot.data ? `Set up ${boot.data.business.name}` : "Set up"} />
    <div className="more-body">
      <p className="tf-start-note">Do these in any order. You can start work now and finish later from More.</p>
      {error || problem ? <Alert title={error || problem} tone="urgent">{error ? <Button onClick={() => void load()}>Try again</Button> : null}</Alert> : null}
      <section className="tf-team-group" aria-label="Your business"><h2>Your business</h2>
        <DirectoryRecord name="Business details" detail={details || "GST and billing address for tax invoices"} value={details ? "Done" : "Add"} href="/more/settings/business?from=setup" /></section>
      <section className="tf-team-group" aria-label="Stock"><h2>Stock</h2>
        <DirectoryRecord name="Godowns" value={places.length > 1 ? String(places.length) : "Add"} href="/more/locations?from=setup"
          detail={places.length > 1 ? places.slice(0, 3).map((row) => row.name).join(", ") + (places.length > 3 ? "…" : "") : places.length ? `${places[0].name} · add your other places` : "Where your stock is kept"} />
        <DirectoryRecord name="Items you already have" onClick={() => setChoosing(true)} disabled={!facts}
          value={!choice ? "Choose" : choice.value === "team" ? "Asked" : "Change"}
          detail={!choice ? "Start fresh, bring lists, or set up with us" : choice.value === "team" ? `With the threadflo team${setup?.chosen_at ? ` · asked ${day(setup.chosen_at)}` : ""}` : choice.title} /></section>
      <section className="tf-team-group" aria-label="People"><h2>People</h2>
        <DirectoryRecord name="Team" detail={team} value={facts?.asking ? "Check" : "Add"} href="/more/team?from=setup" /></section>
      <section className="tf-team-group" aria-label="When you need them"><h2>When you need them</h2>
        <DirectoryRecord name="Invoice numbers" detail="Before your first bill" href="/more/settings/documents" />
        <DirectoryRecord name="Item codes" detail="Before your first item" href="/more/naming-logic" />
        {gstSetupOn() && profile?.gstStatus === "Registered" ? <DirectoryRecord name="GST on your items" detail="Before your first GST bill" href="/more/products/gst?from=setup" /> : null}
        <DirectoryRecord name="Label printing and Tally" detail="On a computer" href="/more/settings/bridge" /></section>
      {setup && !setup.finished_at ? <div><Button variant="contextual" loading={busy} onClick={() => void finish()}>I have finished setting up</Button></div> : null}
    </div>
    <MoreFooter><ActionLink variant="primary" href="/">Open threadflo</ActionLink></MoreFooter>
    {choosing && facts ? <StockChoiceSheet choice={setup?.stock_choice || null} records={setup?.records_today || null} onClose={() => setChoosing(false)}
      onSaved={(saved) => { setChoosing(false); if (saved === "lists") router.push("/more/import-export"); else void load(); }} /> : null}
  </section>;
}

function StockChoiceSheet({ choice, records, onClose, onSaved }: { choice: StockChoice | null; records: RecordsToday | null; onClose: () => void; onSaved: (choice: StockChoice) => void }) {
  const [value, setValue] = useState<StockChoice | "">(choice || ""), [source, setSource] = useState<RecordsToday | "">(records || "");
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  // One id for this sheet, so trying again never sends the team a second request.
  const [submissionId, setSubmissionId] = useState(() => crypto.randomUUID());
  const asked = choice === "team" && value === "team" && source === records;
  async function save() {
    if (!value) return;
    setBusy(true); setError("");
    try {
      const response = await fetch("/api/workspace/setup", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ stockChoice: value, recordsToday: source || null, submissionId }) });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw Error(body.error || "Could not save that. Try again.");
      onSaved(value);
    } catch (reason) { setError((reason as Error).message); setBusy(false); }
  }
  return <Sheet title="Items you already have" onClose={onClose} paused={busy}>
    <fieldset className="tf-team-choices" disabled={busy}><legend className="sr-only">How to bring them in</legend>
      {STOCK_CHOICES.map((item) => <label key={item.value}><input type="radio" name="stock" checked={value === item.value} onChange={() => setValue(item.value)} />
        <span><strong>{item.title}</strong><small>{item.detail}</small></span></label>)}</fieldset>
    {value === "team" ? <>
      <label className="tf-start-field"><span>Where your records are today</span>
        <select value={source} disabled={busy} onChange={(event) => { setSource(event.target.value as RecordsToday); setSubmissionId(crypto.randomUUID()); }}>
          <option value="">Choose</option>{RECORDS_TODAY.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}</select></label>
      <Alert title="You check everything before it is saved">Old bills come in for reference. Opening stock is confirmed with you.</Alert>
    </> : null}
    {error ? <p className="tf-start-error" role="alert">{error}</p> : null}
    <Button variant="primary" loading={busy} disabled={!value || asked || (value === "team" && !source)} onClick={() => void save()}>
      {asked ? "The team has your request" : value === "team" ? "Ask the team" : value === "lists" ? "Open list import" : "Save"}</Button>
    <Button disabled={busy} onClick={onClose}>Cancel</Button>
  </Sheet>;
}
