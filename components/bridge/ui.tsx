"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { AlertCircle, Check, ChevronLeft, MoreHorizontal, X } from "lucide-react";
import { clock, dayTime, timeAgo } from "@/lib/bridge/format";
import type { DisplayStatus, Tone } from "@/lib/bridge/types";

// ---------------------------------------------------------------------------
// Page structure
// ---------------------------------------------------------------------------

export function PageHeader({ title, subtitle, back, status, actions, titleExtra }: {
  title: string;
  subtitle?: ReactNode;
  back?: { href: string; label: string };
  status?: ReactNode;
  actions?: ReactNode;
  titleExtra?: ReactNode;
}) {
  return (
    <header className="br-head">
      <div className="br-head-text">
        {back ? <Link className="br-back" href={back.href}><ChevronLeft />{back.label}</Link> : null}
        <div className="br-title-row"><h1 className="br-title">{title}</h1>{titleExtra}</div>
        {subtitle ? <p className="br-sub">{subtitle}</p> : null}
        {status ? <div style={{ marginTop: 8 }}>{status}</div> : null}
      </div>
      {actions ? <div className="br-head-actions">{actions}</div> : null}
    </header>
  );
}

export function Section({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="br-section">
      <div className="br-section-head"><h2 className="br-h2">{title}</h2>{action}</div>
      {children}
    </section>
  );
}

export function Dot({ tone = "neutral", hollow = false }: { tone?: Tone | "brand"; hollow?: boolean }) {
  return <span className={`br-dot ${hollow ? "hollow" : tone}`} aria-hidden />;
}

export function Badge({ tone = "neutral", children }: { tone?: Tone | "brand"; children: ReactNode }) {
  return <span className={`br-badge ${tone}`}>{children}</span>;
}

const STATUS_TONE: Record<DisplayStatus, Tone | "brand"> = {
  Queued: "neutral", Running: "brand", Completed: "healthy", Failed: "urgent", Paused: "watch", Cancelled: "neutral",
};

export function StatusBadge({ status }: { status: DisplayStatus }) {
  return <Badge tone={STATUS_TONE[status]}>{status}</Badge>;
}

export function Empty({ icon, title, children, action, center = false }: { icon?: ReactNode; title: string; children?: ReactNode; action?: ReactNode; center?: boolean }) {
  return (
    <div className={`br-empty ${center ? "center" : ""}`}>
      {icon ? <span className="br-empty-icon">{icon}</span> : null}
      <h3 className="br-h3">{title}</h3>
      {children ? <p className="br-muted" style={{ maxWidth: 440 }}>{children}</p> : null}
      {action}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Time
// ---------------------------------------------------------------------------

function useNow(intervalMs = 30_000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), intervalMs);
    return () => window.clearInterval(id);
  }, [intervalMs]);
  return now;
}

export function TimeAgo({ iso, prefix }: { iso: string | null | undefined; prefix?: string }) {
  const now = useNow();
  return <time dateTime={iso ?? undefined} title={iso ? dayTime(iso) : undefined} suppressHydrationWarning>{prefix}{timeAgo(iso, now)}</time>;
}

export function Clock({ iso }: { iso: string | null | undefined }) {
  return <time dateTime={iso ?? undefined} title={iso ? dayTime(iso) : undefined} suppressHydrationWarning>{clock(iso)}</time>;
}

export function DayTime({ iso }: { iso: string | null | undefined }) {
  return <time dateTime={iso ?? undefined} suppressHydrationWarning>{dayTime(iso)}</time>;
}

/** Re-fetches server data while the tab is visible, so status stays current. */
export function AutoRefresh({ ms = 10_000 }: { ms?: number }) {
  const router = useRouter();
  useEffect(() => {
    const tick = () => { if (document.visibilityState === "visible") router.refresh(); };
    const id = window.setInterval(tick, ms);
    document.addEventListener("visibilitychange", tick);
    return () => { window.clearInterval(id); document.removeEventListener("visibilitychange", tick); };
  }, [ms, router]);
  return null;
}

// ---------------------------------------------------------------------------
// Toasts and actions
// ---------------------------------------------------------------------------

type ToastState = { message: string; error?: boolean } | null;
const ToastContext = createContext<(message: string, error?: boolean) => void>(() => undefined);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toast, setToast] = useState<ToastState>(null);
  const timer = useRef<number>();
  const show = useCallback((message: string, error = false) => {
    setToast({ message, error });
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setToast(null), error ? 6000 : 3200);
  }, []);
  return (
    <ToastContext.Provider value={show}>
      {children}
      {toast ? <div className={`br-toast ${toast.error ? "error" : ""}`} role={toast.error ? "alert" : "status"}>{toast.error ? <AlertCircle /> : <Check />}{toast.message}</div> : null}
    </ToastContext.Provider>
  );
}

export const useToast = () => useContext(ToastContext);

export class ActionError extends Error {
  constructor(message: string, readonly code?: string, readonly status?: number) {
    super(message);
  }
}

/** POST/PUT to a Bridge API, toast the outcome, refresh server data. */
export function useAction() {
  const router = useRouter();
  const toast = useToast();
  const [pending, setPending] = useState<string | null>(null);
  const run = useCallback(async <T = Record<string, unknown>>(url: string, body: unknown = {}, opts: { success?: string; method?: string; key?: string; silent?: boolean } = {}): Promise<T | null> => {
    setPending(opts.key ?? url);
    try {
      const res = await fetch(url, { method: opts.method ?? "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), credentials: "same-origin" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new ActionError((data as { error?: string }).error || "Something went wrong. Try again.", (data as { code?: string }).code, res.status);
      if (opts.success) toast(opts.success);
      router.refresh();
      return data as T;
    } catch (error) {
      if (!opts.silent) toast(error instanceof Error ? error.message : "Something went wrong.", true);
      if (opts.silent) throw error;
      return null;
    } finally {
      setPending(null);
    }
  }, [router, toast]);
  return { run, pending };
}

// ---------------------------------------------------------------------------
// Overlays
// ---------------------------------------------------------------------------

function useDialog(onClose: () => void) {
  const ref = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const root = ref.current;
    const focusables = () => Array.from(root?.querySelectorAll<HTMLElement>('button:not(:disabled),a[href],input:not(:disabled),select:not(:disabled),textarea:not(:disabled)') ?? []);
    (root?.querySelector<HTMLElement>("[data-autofocus]") ?? focusables()[1] ?? focusables()[0])?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close.current();
      if (e.key === "Tab") {
        const els = focusables();
        if (!els.length) return;
        const first = els[0], last = els[els.length - 1];
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
      }
    };
    document.addEventListener("keydown", onKey);
    return () => { document.body.style.overflow = overflow; document.removeEventListener("keydown", onKey); previous?.focus(); };
  }, []);
  return ref;
}

export function Modal({ title, subtitle, onClose, children, footer, wide = false }: { title: string; subtitle?: ReactNode; onClose: () => void; children: ReactNode; footer?: ReactNode; wide?: boolean }) {
  const ref = useDialog(onClose);
  const id = useId();
  return (
    <div className="br-overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className={`br-modal ${wide ? "wide" : ""}`} role="dialog" aria-modal="true" aria-labelledby={id} ref={ref}>
        <div className="br-modal-head">
          <div><h2 className="br-title" id={id}>{title}</h2>{subtitle ? <p className="br-sub" style={{ marginTop: 6 }}>{subtitle}</p> : null}</div>
          <button type="button" className="br-icon-btn" onClick={onClose} aria-label="Close"><X /></button>
        </div>
        {children}
        {footer ? <div className="br-modal-foot">{footer}</div> : null}
      </div>
    </div>
  );
}

export function Drawer({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const ref = useDialog(onClose);
  const id = useId();
  return (
    <div className="br-overlay br-drawer-overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <aside className="br-drawer" role="dialog" aria-modal="true" aria-labelledby={id} ref={ref}>
        <div className="br-modal-head">
          <h2 className="br-h2" id={id}>{title}</h2>
          <button type="button" className="br-icon-btn" onClick={onClose} aria-label="Close"><X /></button>
        </div>
        {children}
      </aside>
    </div>
  );
}

export type MenuItem = { label: string; onSelect?: () => void; href?: string; danger?: boolean; icon?: ReactNode; disabled?: boolean };

export function Menu({ items, label = "More actions" }: { items: MenuItem[]; label?: string }) {
  const ref = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const onDoc = (e: MouseEvent) => { if (ref.current?.open && !ref.current.contains(e.target as Node)) ref.current.open = false; };
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, []);
  const close = () => { if (ref.current) ref.current.open = false; };
  return (
    <details className="br-menu" ref={ref}>
      <summary className="br-icon-btn" aria-label={label}><MoreHorizontal /></summary>
      <div className="br-popover" role="menu">
        {items.filter((i) => !i.disabled).map((item) => item.href
          ? <Link key={item.label} href={item.href} role="menuitem" onClick={close} className={item.danger ? "br-danger-text" : ""}>{item.icon}{item.label}</Link>
          : <button key={item.label} type="button" role="menuitem" className={item.danger ? "br-danger-text" : ""} onClick={() => { close(); item.onSelect?.(); }}>{item.icon}{item.label}</button>)}
      </div>
    </details>
  );
}

export function Confirm({ title, body, confirmLabel, danger = false, onConfirm, onClose, pending = false }: { title: string; body: ReactNode; confirmLabel: string; danger?: boolean; onConfirm: () => void; onClose: () => void; pending?: boolean }) {
  return (
    <Modal title={title} onClose={onClose} footer={<>
      <button type="button" className="br-btn" onClick={onClose}>Cancel</button>
      <button type="button" className={`br-btn ${danger ? "danger-solid" : "primary"}`} onClick={onConfirm} disabled={pending} data-autofocus>{confirmLabel}</button>
    </>}>
      <div className="br-muted">{body}</div>
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// Inputs
// ---------------------------------------------------------------------------

export function Toggle({ checked, onChange, label, disabled }: { checked: boolean; onChange: (next: boolean) => void; label: string; disabled?: boolean }) {
  return <button type="button" role="switch" aria-checked={checked} aria-label={label} className="br-toggle" disabled={disabled} onClick={() => onChange(!checked)} />;
}

export function OptionCard({ selected, onSelect, icon, title, description, kind = "radio", disabled }: { selected: boolean; onSelect: () => void; icon?: ReactNode; title: string; description?: ReactNode; kind?: "radio" | "check" | "none"; disabled?: boolean }) {
  return (
    <button type="button" role={kind === "check" ? "checkbox" : "radio"} aria-checked={selected} className="br-option" onClick={onSelect} disabled={disabled}>
      {icon ? <span className="br-option-icon">{icon}</span> : null}
      <span className="br-option-text"><strong>{title}</strong>{description ? <span>{description}</span> : null}</span>
      {kind === "radio" ? <span className="br-radio" /> : kind === "check" ? <span className="br-check"><Check /></span> : null}
    </button>
  );
}
