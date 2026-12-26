"use client";
import { useRef, useState, type ReactNode } from "react";
import { ArrowLeft, ChevronRight, Pause, Play } from "lucide-react";
import type { Item, Line } from "@/lib/whatsapp/model";

export function Page({ kicker, title, count, back, children, actions, tab, low }: { kicker?: ReactNode; title?: ReactNode; count?: string; back?: () => void; children?: ReactNode; actions?: ReactNode; tab?: boolean; /** Buttons that sit above the tab bar. */ low?: boolean }) {
  return <section className={`wa-page${tab ? " wa-tab" : ""}${low ? " wa-low" : ""}`}>
    {back && <div className="wa-top"><button type="button" className="wa-back" aria-label="Back" onClick={back}><ArrowLeft size={20} strokeWidth={1.7} aria-hidden /></button>{count && <span className="wa-count">{count}</span>}</div>}
    <div className="wa-content">{kicker && <p className="wa-kicker">{kicker}</p>}{title && <h1 tabIndex={-1}>{title}</h1>}{children}</div>
    {actions && <div className="wa-actions">{actions}</div>}
  </section>;
}
export const Section = ({ title, count, open, children }: { title: string; count?: number; open?: () => void; children: ReactNode }) => <section className="wa-section">
  <div className="wa-section-head"><h2>{title}</h2>{count !== undefined && (open ? <button type="button" onClick={open} aria-label={`${title}, see all ${count}`}>{count}<ChevronRight size={16} aria-hidden /></button> : <span>{count}</span>)}</div>{children}</section>;
export const Open = ({ lead, title, note, onClick }: { lead?: ReactNode; title: string; note?: string; onClick?: () => void }) => {
  const inner = <>{lead}<span className="wa-words"><strong>{title}</strong>{note && <small>{note}</small>}</span>{onClick && <ChevronRight size={16} aria-hidden />}</>;
  return onClick ? <button type="button" className="wa-open" onClick={onClick}>{inner}</button> : <div className="wa-open">{inner}</div>;
};
export const Facts = ({ rows }: { rows: [string, ReactNode][] }) => <dl className="wa-facts">{rows.map(([label, value], i) => <div key={i}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>;
export const Initial = ({ name, big }: { name: string; big?: boolean }) => <span className={`wa-initial${big ? " wa-big" : ""}`} aria-hidden>{name.trim()[0]?.toUpperCase()}</span>;
/* eslint-disable-next-line @next/next/no-img-element -- private, signed pictures do not go through the shared optimiser */
export const Photo = ({ src, name, className = "" }: { src: string | null | undefined; name: string; className?: string }) => src ? <img className={`wa-photo ${className}`} src={src} alt={name} loading="lazy" /> : <span className={`wa-photo wa-none ${className}`} role="img" aria-label={`${name}, no photo`} />;
export function Thumb({ item }: { item: Item }) {
  if (item.photo && item.source !== "bill") return <Photo src={item.photo} name="" className="wa-thumb" />;
  if (item.voice) return <span className="wa-thumb wa-icon" aria-hidden><Play size={16} fill="currentColor" /></span>;
  if (item.kind === "answer" || item.kind.startsWith("promise")) return <Initial name={item.person} />;
  return <span className="wa-thumb wa-icon" aria-hidden><i className="wa-paper"><b /><u /><u /><b /></i></span>;
}
export const Chat = ({ lines }: { lines: Line[] }) => <div className="wa-chat" role="group" aria-label="From the chat">{lines.map((l, i) => <div key={i} className={l.me ? "wa-mine" : ""}><small>{l.who}</small><p>{l.text}</p></div>)}</div>;
const BARS = [5, 9, 14, 8, 18, 12, 7, 16, 20, 10, 6, 13, 19, 9, 15, 7, 11, 18, 12, 6, 14, 10, 17, 8, 12, 5];
export function Voice({ file, seconds }: { file?: string; seconds: number }) {
  const audio = useRef<HTMLAudioElement>(null), [on, setOn] = useState(false), [failed, setFailed] = useState(false);
  const press = () => { const a = audio.current; if (!a) return; if (on) a.pause(); else void a.play().catch(() => setFailed(true)); };
  return <><div className="wa-voice"><button type="button" onClick={press} disabled={!file} aria-label={on ? "Pause the voice note" : "Play the voice note"}>{on ? <Pause size={16} fill="currentColor" /> : <Play size={16} fill="currentColor" />}</button>
    <span className="wa-wave" aria-hidden>{BARS.map((h, i) => <i key={i} style={{ height: h }} />)}</span><time>{Math.floor(seconds / 60)}:{String(Math.round(seconds % 60)).padStart(2, "0")}</time>
    {file && <audio ref={audio} src={file} preload="none" onPlay={() => setOn(true)} onPause={() => setOn(false)} onEnded={() => setOn(false)} onError={() => setFailed(true)} />}</div>{failed && <p className="wa-note" role="status">This voice note could not be played. Listen to it in WhatsApp.</p>}</>;
}
export const Main = ({ children, onClick, busy, caution }: { children: ReactNode; onClick: () => void; busy?: boolean; caution?: boolean }) => <button type="button" className={`wa-main${caution ? " wa-caution" : ""}`} onClick={onClick} disabled={busy}>{children}</button>;
export const Quiet = ({ children, onClick, busy }: { children: ReactNode; onClick: () => void; busy?: boolean }) => <button type="button" className="wa-quiet" onClick={onClick} disabled={busy}>{children}</button>;
