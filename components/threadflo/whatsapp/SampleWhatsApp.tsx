"use client";
/** The same screens on made-up data, kept in memory. For looking at the design; nothing is read, sent or stored. */
import { useEffect, useRef, useState } from "react";
import { Ellipsis, House, TrendingUp, UsersRound } from "lucide-react";
import { apply, look, plan, type Rows } from "@/lib/whatsapp/model";
import { SAMPLE_ME, sampleRows } from "@/lib/whatsapp/sample";
import { WhatsApp } from "./WhatsApp";

const TABS = [["", "Home", House], ["demand", "Demand", TrendingUp], ["people", "People", UsersRound], ["more", "More", Ellipsis]] as const;
export function SampleWhatsApp({ now = Date.now(), start, photos = (p) => p }: { now?: number; start?: Rows; photos?: (path: string) => string }) {
  const [rows, setRows] = useState<Rows>(() => { const r = start ?? sampleRows(now), fix = (p: string | null | undefined) => (p ? photos(p) : null); return { ...r, designs: r.designs.map((d) => ({ ...d, photo: fix(d.photo) })), items: r.items.map((i) => (i.data.photo ? { ...i, data: { ...i.data, photo: fix(i.data.photo)! } } : i)) }; });
  const [trail, setTrail] = useState<string[]>([""]), held = useRef(rows), path = trail[trail.length - 1], id = useRef(0);
  useEffect(() => { held.current = rows; }, [rows]);
  const state = look(rows, SAMPLE_ME, now), tab = path.split("/")[0], bar = ["", "demand", "people", "more"].includes(tab);
  return <div className="tf-app tf-approved">
    <div className="tf-route-content"><WhatsApp state={state} finish={async () => { throw Error("In the app, this opens the form with what was said already filled in."); }} now={() => now} path={path} back={() => setTrail((t) => (t.length > 1 ? t.slice(0, -1) : [""]))} go={(p, replace) => setTrail((t) => (["", "demand", "people", "more"].includes(p) ? [p] : [...(replace ? t.slice(0, -1) : t), p]))}
      act={async (action) => { const next = apply(held.current, SAMPLE_ME, plan(held.current, SAMPLE_ME, action, now, () => `new${++id.current}`)); held.current = next; setRows(next); return look(next, SAMPLE_ME, now); }} /></div>
    {bar && <nav className="tf-tabbar" aria-label="Main navigation">{TABS.map(([href, label, Icon]) => <a key={href} role="link" tabIndex={0} className="tf-tab" aria-current={tab === href ? "page" : undefined} onClick={() => setTrail([href])} onKeyDown={(e) => { if (e.key === "Enter") setTrail([href]); }}><Icon size={20} strokeWidth={1.7} aria-hidden />{label}</a>)}</nav>}
  </div>;
}
