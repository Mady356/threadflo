"use client";
import { useSearchParams } from "next/navigation";
import { useEffect, useState, type HTMLAttributes, type ReactNode } from "react";
import { ewayFile, ewayFileName, ewayProblems, type EwayAnswers, type EwayField, type EwayProblem } from "@/lib/eway/file";
import { pinIn, stateName } from "@/lib/eway/pins";
import type { EwaySource } from "@/lib/eway/source";
import { copyText, downloadFiles } from "@/lib/share/native";
import { captureJSON } from "@/lib/smart-capture/client";
import { gstinState } from "@/lib/tax/gst";
import { businessToday } from "@/lib/threadflo/business-calendar";
import { Alert, Button, EditableField, Screen } from "../ui";
import { spaced } from "./EwayRow";
import "../list-import.css";
import "./eway.css";

type Evidence = { eway_number: string; generated_on: string };
export type EwayState = { evidence: Evidence | null; canRecord: boolean; source?: EwaySource; stop?: string; number?: boolean };
const rupees = (paise: number) => `₹${(paise / 100).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
const date = (iso: string) => new Date(`${iso.slice(0, 10)}T00:00:00`).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });

export function EwayBillPage() {
  const id = useSearchParams().get("visit") || "", [state, setState] = useState<EwayState>(), [trouble, setTrouble] = useState(""), [turn, setTurn] = useState(0);
  const url = `/api/sales/visits/${encodeURIComponent(id)}/eway`, back = `/sales?visit=${encodeURIComponent(id)}`;
  useEffect(() => {
    let here = true; setTrouble("");
    void captureJSON(url).then((value) => { if (here) setState(value as EwayState); }).catch((error) => { if (here) setTrouble((error as Error).message); });
    return () => { here = false; };
  }, [url, turn]);
  if (!state) return <Screen className="tf-import-task ew" detail title="E-way bill" back={back} footer={trouble ? <Button onClick={() => setTurn(turn + 1)}>Try again</Button> : undefined}>{trouble ? <Alert title={trouble} tone="urgent" /> : <p className="ew-say" role="status">Opening the invoice…</p>}</Screen>;
  return <EwayBill key={id} state={state} back={back} record={async (number, on) => (await captureJSON(url, { number, date: on, evidence: "Number typed in from the e-way bill portal" })).evidence as Evidence} />;
}

/** The shop's own side is the same every time, so this device remembers it. Nothing about a customer is kept. */
const memory = (gstin: string) => `threadflo:eway:from:v1:${gstin}`;
type Kept = Pick<EwayAnswers, "fromPin" | "fromPlace" | "transporterId" | "transporterName">;
const kept = (gstin: string): Partial<Kept> => { try { return JSON.parse(localStorage.getItem(memory(gstin)) || "{}") || {}; } catch { return {}; } };
const keep = (gstin: string, a: EwayAnswers) => { try { const { fromPin, fromPlace, transporterId, transporterName } = a, before = kept(gstin); localStorage.setItem(memory(gstin), JSON.stringify({ fromPin, fromPlace, transporterId: transporterId || before.transporterId, transporterName: transporterName || before.transporterName })); } catch { /* Asked again next time. */ } };
function start(s: EwaySource): EwayAnswers {
  const old = kept(s.from.gstin), named = s.transport.transporter, same = !named || named === old.transporterName;
  return {
    fromPin: old.fromPin || pinIn(s.from.address, gstinState(s.from.gstin)), fromPlace: old.fromPlace || "", toPin: pinIn(s.to.address, s.to.state), toPlace: "",
    by: s.transport.vehicle || !named ? "vehicle" : "transporter", vehicle: s.transport.vehicle, transporterId: same ? old.transporterId || "" : "", transporterName: named || old.transporterName || "",
    mode: "", receipt: s.transport.receipt, receiptDate: "", distance: "",
  };
}

export function EwayBill({ state, back, record }: { state: EwayState; back?: string; record: (number: string, on: string) => Promise<Evidence> }) {
  const [evidence, setEvidence] = useState(state.evidence), [at, setAt] = useState<"details" | "portal">("details"), today = businessToday();
  const go = (next: typeof at) => { setAt(next); window.scrollTo(0, 0); };
  const page = (body: ReactNode, footer?: ReactNode, onBack?: () => void) => <Screen key={`${at}${!!evidence}`} className="tf-import-task ew" detail title="E-way bill" back={onBack ? undefined : back} onBack={onBack} footer={footer}>{body}</Screen>;
  if (evidence) return page(<Part title="E-way bill number"><p className="ew-number">{spaced(evidence.eway_number)}</p><p className="ew-say">Made on {date(evidence.generated_on)}. Typed in from the portal by your team.</p></Part>, <Copy text={evidence.eway_number} />);
  if (!state.canRecord) return page(<Alert title="The owner or a manager makes the e-way bill">Nothing has been recorded for this invoice yet.</Alert>);
  if (!state.source) return page(<><Alert title={state.stop || "There is no file for this invoice"} tone="watch" />{state.number && <Record today={today} record={record} done={setEvidence} />}</>);
  return <Make source={state.source} today={today} at={at} go={go} page={page} record={record} done={setEvidence} />;
}

function Make({ source: s, today, at, go, page, record, done }: { source: EwaySource; today: string; at: "details" | "portal"; go: (at: "details" | "portal") => void; page: (body: ReactNode, footer?: ReactNode, onBack?: () => void) => ReactNode; record: (number: string, on: string) => Promise<Evidence>; done: (evidence: Evidence) => void }) {
  const [a, setA] = useState(() => start(s)), [wrong, setWrong] = useState<EwayProblem[]>([]), [made, setMade] = useState(""), state = stateName(s.to.state), fixed = ewayProblems(s, a, today).filter((p) => !p.field);
  const set = (field: EwayField, value: string) => { setA({ ...a, [field]: value }); setWrong(wrong.filter((p) => p.field !== field)); };
  const save = () => downloadFiles([new File([JSON.stringify(ewayFile(s, a))], ewayFileName(s.invoice), { type: "application/json" })]);
  function make() {
    const found = ewayProblems(s, a, today); setWrong(found);
    if (found.length) { if (found[0].field) document.getElementById(`ew-${found[0].field}`)?.focus(); return; }
    keep(s.from.gstin, a); save(); setMade(ewayFileName(s.invoice)); go("portal");
  }
  const ask = (field: EwayField, label: string, input: HTMLAttributes<HTMLInputElement> & { type?: string; maxLength?: number } = {}, digits = false) => { const say = wrong.find((p) => p.field === field)?.say; return <div className="ew-field" data-wrong={say ? "" : undefined}>
    <EditableField label={label}><input id={`ew-${field}`} value={a[field]} autoComplete="off" aria-invalid={!!say} aria-describedby={say ? `ew-${field}-say` : undefined} {...(digits ? { inputMode: "numeric" as const } : {})} {...input} onChange={(e) => set(field, digits ? e.target.value.replace(/\D/g, "") : e.target.value)} /></EditableField>{say && <small id={`ew-${field}-say`}>{say}</small>}</div>; };
  if (at === "portal") return page(<>
    {made && <Alert title="The file is saved on this device">{made}</Alert>}
    {made && <Part title="Now on the government portal"><ol className="ew-steps">
      <li>Open <b>ewaybillgst.gov.in</b> and log in with the shop’s own login.</li>
      <li>Choose <b>e-Way bill</b>, then <b>Generate Bulk</b>.</li>
      <li>Pick this file and press <b>Upload & Generate</b>.</li>
      <li>The portal shows a 12-digit number. Type it below.</li>
    </ol><p className="ew-say">Until the portal gives a number, there is no e-way bill.</p></Part>}
    <Record date={s.date} today={today} record={record} done={done} />
  </>, made ? <Button onClick={save}>Save the file again</Button> : undefined, () => go("details"));
  const due = s.status === "required" ? { title: "Needed before the goods leave", say: `Goods worth more than ₹50,000 are going to ${state}.` } : s.status === "not_required" ? { title: "Not needed for this invoice", say: "It is for ₹50,000 or less. You can still make one." } : { title: `Check the limit in ${state}`, say: "For goods that stay in one state, the state sets the limit. It is often ₹50,000 and in some states more." };
  return page(<>
    <Alert title={due.title} tone={s.status === "required" ? "watch" : "neutral"}>{due.say}</Alert>
    {fixed.map((p) => <Alert key={p.say} title={p.say} tone="urgent" />)}
    {s.returned && <Alert title="Some goods on this invoice have come back" tone="watch">The file lists the whole invoice.</Alert>}
    <Part title={`${s.to.name} · ${rupees(s.payable)}`} note={`Invoice ${s.invoice} · ${date(s.date)}`} />
    <Part title="Leaving from" note={s.from.address}><div className="ew-pair">{ask("fromPin", "PIN code", { maxLength: 6 }, true)}{ask("fromPlace", "Town", { maxLength: 50 })}</div></Part>
    <Part title="Going to" note={`${s.to.address} · ${state}`}><div className="ew-pair">{ask("toPin", "PIN code", { maxLength: 6 }, true)}{ask("toPlace", "Town", { maxLength: 50 })}</div></Part>
    <Part title="How it is going" group>
      {([["vehicle", "By road, and I know the vehicle"], ["transporter", "A transporter will add the vehicle"], ["other", "By train, air or ship"]] as const).map(([value, label]) => <label key={value} className="ew-choice"><input type="radio" name="by" checked={a.by === value} onChange={() => { setA({ ...a, by: value }); setWrong([]); }} />{label}</label>)}
      {a.by === "vehicle" && ask("vehicle", "Vehicle number", { maxLength: 20, autoCapitalize: "characters" })}
      {a.by === "transporter" && <>{ask("transporterId", "Transporter’s GST number or ID", { maxLength: 20, autoCapitalize: "characters" })}{ask("transporterName", "Transporter’s name (optional)", { maxLength: 100 })}</>}
      {a.by === "other" && <><div className="ew-field" data-wrong={wrong.some((p) => p.field === "mode") ? "" : undefined}><EditableField label="Going by"><select id="ew-mode" value={a.mode} onChange={(e) => set("mode", e.target.value)}><option value="">Choose</option><option value="rail">Train</option><option value="air">Air</option><option value="ship">Ship</option></select></EditableField>{wrong.filter((p) => p.field === "mode").map((p) => <small key={p.say}>{p.say}</small>)}</div>{ask("receipt", "Transport receipt number", { maxLength: 15 })}{ask("receiptDate", "Date on the receipt", { type: "date" })}</>}
      {ask("distance", "Distance in km (optional)", { maxLength: 4 }, true)}
      <p className="ew-say">Leave the distance blank and the portal works it out from the PIN codes.</p>
    </Part>
  </>, <>{wrong.length > 0 && <p className="ew-say" role="alert">{wrong.length === 1 ? "One thing to fix." : `${wrong.length} things to fix.`}</p>}<Button variant="primary" disabled={fixed.length > 0} onClick={make}>Make the file</Button><Button onClick={() => { setMade(""); go("portal"); }}>I already have the number</Button></>);
}

function Record({ date: issued, today, record, done }: { date?: string; today: string; record: (number: string, on: string) => Promise<Evidence>; done: (evidence: Evidence) => void }) {
  const [number, setNumber] = useState(""), [on, setOn] = useState(today), [busy, setBusy] = useState(false), [trouble, setTrouble] = useState("");
  async function save() {
    if (number.length !== 12) return setTrouble("The e-way bill number has 12 digits.");
    setBusy(true); setTrouble("");
    try { done(await record(number, on)); } catch (error) { setTrouble((error as Error).message); setBusy(false); }
  }
  return <Part title="Number from the portal">
    <EditableField label="12-digit e-way bill number"><input inputMode="numeric" autoComplete="off" value={number} onChange={(e) => { setTrouble(""); setNumber(e.target.value.replace(/\D/g, "").slice(0, 12)); }} /></EditableField>
    <EditableField label="Made on"><input type="date" min={issued} max={today} value={on} onChange={(e) => setOn(e.target.value)} /></EditableField>
    {trouble && <Alert title={trouble} tone="urgent" />}
    <Button variant="primary" loading={busy} onClick={() => void save()}>Save the number</Button>
  </Part>;
}
const Part = ({ title, note, group, children }: { title: string; note?: ReactNode; group?: boolean; children?: ReactNode }) => <section className="ew-part" role={group ? "radiogroup" : undefined} aria-label={group ? title : undefined}><h2>{title}</h2>{note && <p className="ew-say">{note}</p>}{children}</section>;
function Copy({ text }: { text: string }) { const [done, setDone] = useState(false); return <Button variant="primary" onClick={async () => setDone(await copyText(text))}>{done ? "Copied" : "Copy the number"}</Button>; }
