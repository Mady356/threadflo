"use client";

import Link from "next/link";
import { useEffect, useId, useRef, type ReactNode, type ButtonHTMLAttributes } from "react";
import { ChevronLeft, ChevronRight, ImageIcon, Search, X } from "lucide-react";
import { PrimaryActionBar } from "./foundation";

// Shared screen chrome. Layout and behavior are unchanged.

export function Screen({ title, back, action, children, footer, tabs, detail = false }: { title?: string; back?: string; action?: ReactNode; children: ReactNode; footer?: ReactNode; tabs?: ReactNode; detail?: boolean }) {
  return <section className={`tf-screen ${detail ? "tf-detail" : ""}`}><div className="tf-safe-top" />{title ? <header className={`tf-top ${detail ? "tf-record-top" : ""}`}>{back ? <Link className="tf-back" href={back} aria-label="Back"><ChevronLeft /></Link> : null}<h1>{title}</h1>{action}</header> : null}{tabs}<div className="tf-body">{children}</div>{footer ? <PrimaryActionBar className="tf-footer">{footer}</PrimaryActionBar> : null}</section>;
}
export function Button({ variant, className = "", ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: "primary" | "danger" }) { return <button type="button" {...props} className={`tf-button ${variant ? `tf-${variant}` : ""} ${className}`} />; }
export function SearchEntry() { return <Link href="/search" className="tf-search" aria-label="Search item code, invoice, phone"><Search />Search item code, invoice, phone</Link>; }
export function SearchInput({ value, onChange, placeholder = "Search", autoFocus = false }: { value: string; onChange: (value: string) => void; placeholder?: string; autoFocus?: boolean }) { return <label className="tf-search"><Search /><input aria-label={placeholder} placeholder={placeholder} value={value} onChange={e => onChange(e.target.value)} autoFocus={autoFocus} /></label>; }
export function thumbnailSrc(src: string) { return /^\/api\/capture\/assets\/[^/?]+$/.test(src) ? `${src}?view=thumbnail` : src; }
export function Photo({ src, icon, primary = false }: { src?: string | null; icon?: ReactNode; primary?: boolean }) { return <span className={`tf-photo ${primary ? "tf-primary" : ""}`}>{src ? <img src={primary ? src : thumbnailSrc(src)} alt="" loading="lazy" decoding="async" /> : icon || <ImageIcon />}</span>; }
export function Row({ title, meta, photo, end, href, onClick, watch = false }: { title: string; meta?: ReactNode; photo?: ReactNode; end?: ReactNode; href?: string; onClick?: () => void; watch?: boolean }) {
  const content = <>{photo}<span className="tf-grow"><span className="tf-name" style={{ display: "block" }}>{title}</span>{meta ? <span className="tf-meta" style={{ display: "block" }}>{meta}</span> : null}</span>{end || ((href || onClick) ? <ChevronRight className="tf-chevron" /> : null)}</>;
  const className = `tf-row ${watch ? "tf-watch" : ""}`;
  return href ? <Link href={href} prefetch={false} className={className}>{content}</Link> : onClick ? <button type="button" className={className} onClick={onClick}>{content}</button> : <div className={className}>{content}</div>;
}
export function Badge({ children, tone = "neutral" }: { children: ReactNode; tone?: "neutral" | "healthy" | "watch" | "urgent" }) { return <span className={`tf-badge tf-${tone}`}>{children}</span>; }
export function Alert({ title, children, tone = "neutral" }: { title: string; children?: ReactNode; tone?: "neutral" | "watch" | "urgent" }) { return <div className={`tf-alert tf-${tone}`} role={tone === "urgent" ? "alert" : "status"}><strong>{title}</strong>{children}</div>; }
export function Sheet({ title, children, onClose, paused = false }: { title: string; children: ReactNode; onClose: () => void; paused?: boolean }) {
  const ref = useRef<HTMLDivElement>(null); const titleId = useId();
  const pausedRef = useRef(paused); pausedRef.current = paused;
  const closeRef = useRef(onClose); closeRef.current = onClose;
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const overflow = document.body.style.overflow; document.body.style.overflow = "hidden";
    const root = ref.current; const focusable = () => Array.from(root?.querySelectorAll<HTMLElement>('button:not(:disabled),a[href],input:not(:disabled),select:not(:disabled),textarea:not(:disabled),[tabindex="0"]') || []);
    focusable()[0]?.focus();
    const key = (e: KeyboardEvent) => { if (pausedRef.current) return; if (e.key === "Escape") closeRef.current(); if (e.key === "Tab") { const els = focusable(), first = els[0], last = els[els.length - 1]; if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last?.focus(); } else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first?.focus(); } } };
    document.addEventListener("keydown", key); return () => { document.body.style.overflow = overflow; document.removeEventListener("keydown", key); previous?.focus(); };
  }, []);
  return <div className="tf-overlay" onMouseDown={e => { if (e.target === e.currentTarget) onClose(); }}><div className="tf-sheet" role="dialog" aria-modal="true" aria-labelledby={titleId} ref={ref}><div className="tf-grab" /><div className="tf-sheet-head"><h2 id={titleId}>{title}</h2><button type="button" className="tf-back" onClick={onClose} aria-label="Close"><X /></button></div>{children}</div></div>;
}
export function Field({ label, value, onChange, type = "text", options, readOnly = false, confidence }: { label: string; value?: string | number | boolean; onChange?: (value: string | boolean) => void; type?: string; options?: { value: string; label: string }[]; readOnly?: boolean; confidence?: "h" | "w" | "u" }) {
  const watch = confidence === "w"; return <label className={`tf-field ${watch ? "tf-watch" : ""}`}><span>{label}</span>{readOnly ? <span className="tf-value">{String(value ?? "") || "—"}</span> : type === "toggle" ? <button type="button" className="tf-toggle" role="switch" aria-label={label} aria-checked={Boolean(value)} onClick={() => onChange?.(!value)} /> : options ? <select aria-label={label} value={String(value ?? "")} onChange={e => onChange?.(e.target.value)}><option value="">Choose</option>{options.map(o => <option value={o.value} key={o.value}>{o.label}</option>)}</select> : <input aria-label={label} type={type} step={type === "number" ? "any" : undefined} value={String(value ?? "")} placeholder="Add" onChange={e => onChange?.(e.target.value)} />}{confidence && confidence !== "u" ? <span className={`tf-dot ${watch ? "tf-watch" : ""}`} title={watch ? "Check this field" : "Read with confidence"} /> : null}</label>;
}
export function Empty({ title, children }: { title: string; children?: ReactNode }) { return <div className="tf-empty"><h2>{title}</h2><div className="tf-sub">{children}</div></div>; }
export const money = (value: number) => new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", minimumFractionDigits: 0, maximumFractionDigits: 2 }).format(value);
export const taxMoney = (value: number) => new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value);

// Semantic names for redesigned modules reuse the established implementations.
export { SearchInput as SearchField, Row as RecordCard, Field as FormField, Badge as StatusIndicator };
