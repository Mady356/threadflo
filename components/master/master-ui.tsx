"use client";

import {
  type ButtonHTMLAttributes,
  type ReactNode,
  useEffect,
  useRef,
} from "react";
import { ListFilter, Search, X } from "lucide-react";

/* ------------------------------------------------------------------ tokens */

export const MASTER_PAGE_BG = "bg-[#f7f3ea]";
export const MASTER_SURFACE = "bg-[#fbf8f1]";
export const MASTER_BORDER = "border-[#e4d9c8]";
export const MASTER_INK = "text-[#213629]";
export const MASTER_MUTED = "text-[#776f63]";
export const MASTER_GREEN = "bg-[#17452f]";
export const MASTER_GREEN_TEXT = "text-[#17452f]";
export const MASTER_SELECTED = "bg-[#eaf1ea]";

/* ------------------------------------------------------------------ helpers */

export function masterInitials(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  const a = parts[0]?.[0] || "I";
  const b = parts[1]?.[0] || parts[0]?.[1] || "M";
  return (a + b).toUpperCase();
}

const MARKER_COLORS = [
  "bg-[#5b7fad]",
  "bg-[#b08a3c]",
  "bg-[#9a6b7c]",
  "bg-[#6f7d4e]",
  "bg-[#8b3a3a]",
  "bg-[#3d4f6f]",
  "bg-[#a07840]",
  "bg-[#5a6e5a]",
];

export function markerColorFor(seed: string) {
  let hash = 0;
  for (let i = 0; i < seed.length; i += 1) hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  return MARKER_COLORS[hash % MARKER_COLORS.length];
}

export function formatMasterDate(value?: string | null) {
  if (!value) return "—";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value.slice(0, 10);
  return d.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });
}

export function formatMasterInr(value?: number | null) {
  const n = Number(value || 0);
  return `₹ ${n.toLocaleString("en-IN")}`;
}

export type MasterIssue = {
  label: string;
  tone: "ok" | "warn" | "danger" | "neutral" | "info";
};

export function topIssue(issues: MasterIssue[]): { primary: MasterIssue; more: number } | null {
  if (!issues.length) return { primary: { label: "Complete", tone: "ok" }, more: 0 };
  const primary = issues[0];
  return { primary, more: Math.max(0, issues.length - 1) };
}

/* --------------------------------------------------------------- primitives */

export function MasterTabs({
  tabs,
  active,
  onChange,
}: {
  tabs: Array<{ key: string; label: string }>;
  active: string;
  onChange: (key: string) => void;
}) {
  return (
    <nav className="flex flex-wrap items-end gap-0 border-b border-[#e4d9c8]" aria-label="Master tabs">
      {tabs.map((tab) => {
        const isActive = tab.key === active;
        return (
          <button
            key={tab.key}
            type="button"
            onClick={() => onChange(tab.key)}
            className={`relative px-3.5 py-2 text-[13px] transition ${
              isActive
                ? "bg-[#fbf8f1] font-semibold text-ink"
                : "font-medium text-muted hover:text-ink"
            }`}
          >
            {tab.label}
            {isActive && <span className="absolute inset-x-0 bottom-0 h-[2px] bg-[#17452f]" />}
          </button>
        );
      })}
    </nav>
  );
}

export function MasterSearchBar({
  value,
  onChange,
  placeholder,
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
}) {
  return (
    <label className="relative min-w-0 flex-1">
      <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[#aca397]" />
      <input
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        className="h-[34px] w-full border border-[#e4d9c8] bg-[#fbf8f1] pl-9 pr-3 text-[13px] text-ink outline-none placeholder:text-[#c5beb3] focus:border-sage focus:ring-1 focus:ring-sage/20"
      />
    </label>
  );
}

export function MasterFilterButton({
  active,
  onClick,
  open,
}: {
  active?: boolean;
  onClick: () => void;
  open?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-expanded={open}
      className={`inline-flex h-[34px] items-center gap-1.5 border px-3 text-[13px] font-semibold ${
        active || open
          ? "border-sage bg-sageSoft text-[#17452f]"
          : "border-[#e4d9c8] bg-[#fbf8f1] text-muted hover:border-[#cbbda8]"
      }`}
    >
      <ListFilter size={14} />
      Filters
    </button>
  );
}

export function MasterFilterPopover({
  open,
  onClose,
  children,
  anchorRef,
  title = "Filters",
}: {
  open: boolean;
  onClose: () => void;
  children: ReactNode;
  anchorRef?: React.RefObject<HTMLElement | null>;
  title?: string;
}) {
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDoc = (event: MouseEvent) => {
      const target = event.target as Node;
      if (panelRef.current?.contains(target)) return;
      if (anchorRef?.current?.contains(target)) return;
      onClose();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    document.addEventListener("mousedown", onDoc);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDoc);
      document.removeEventListener("keydown", onKey);
    };
  }, [open, onClose, anchorRef]);

  if (!open) return null;

  return (
    <div
      ref={panelRef}
      className="absolute right-0 top-[calc(100%+6px)] z-30 w-[280px] border border-[#e4d9c8] bg-[#fbf8f1] p-3 shadow-[0_8px_24px_rgba(33,54,41,0.08)]"
      role="dialog"
      aria-label="Filters"
    >
      <div className="mb-2 flex items-center justify-between">
        <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-[#776f63]">{title}</p>
        <button type="button" onClick={onClose} className="text-[#aca397] hover:text-[#213629]" aria-label="Close filters">
          <X size={14} />
        </button>
      </div>
      {children}
    </div>
  );
}

export function MasterFilterSelect({
  label,
  value,
  onChange,
  options,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: Array<{ value: string; label: string }>;
}) {
  return (
    <label className="mb-2 grid gap-1 text-[11px] font-semibold uppercase tracking-[0.08em] text-[#776f63]">
      {label}
      <select
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="h-8 border border-[#e4d9c8] bg-white px-2 text-sm font-medium normal-case tracking-normal text-[#213629] outline-none focus:border-[#315746]"
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </label>
  );
}

export function MasterQuickFilters({
  options,
  value,
  onChange,
}: {
  options: Array<{ value: string; label: string }>;
  value: string | null;
  onChange: (value: string | null) => void;
}) {
  return (
    <div className="mt-1 border-t border-[#e4d9c8] pt-2">
      <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-[0.08em] text-[#776f63]">Quick filters</p>
      <div className="grid gap-1">
        {options.map((option) => (
          <label key={option.value} className="flex cursor-pointer items-center gap-2 text-sm text-[#213629]">
            <input
              type="radio"
              name="master-quick-filter"
              checked={value === option.value}
              onChange={() => onChange(option.value)}
              className="accent-[#17452f]"
            />
            {option.label}
          </label>
        ))}
      </div>
    </div>
  );
}

export function MasterClearFilters({ onClick }: { onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="mt-2 text-xs font-semibold text-[#17452f] hover:underline">
      Clear all filters
    </button>
  );
}

export function MasterAddButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="inline-flex h-[34px] shrink-0 items-center gap-1.5 bg-[#17452f] px-3.5 text-[13px] font-semibold text-white hover:bg-sageDark"
    >
      <span className="text-base leading-none">+</span>
      {label}
    </button>
  );
}

export function MasterToolbar({ children }: { children: ReactNode }) {
  return <div className="relative flex flex-wrap items-center gap-2 py-3">{children}</div>;
}

export function MasterLayout({
  contextOpen,
  context,
  children,
}: {
  contextOpen: boolean;
  context?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className={contextOpen ? "grid min-h-[520px] gap-0 lg:grid-cols-[minmax(0,1fr)_340px]" : "grid min-h-[520px]"}>
      <div className="min-w-0">{children}</div>
      {contextOpen && context ? (
        <>
          <div className="fixed inset-0 z-40 bg-[#213629]/20 lg:hidden" aria-hidden />
          <aside className="fixed inset-y-0 right-0 z-50 w-[min(340px,92vw)] border-l border-[#e4d9c8] bg-[#fbf8f1] lg:static lg:z-auto lg:w-auto lg:border-l">
            {context}
          </aside>
        </>
      ) : null}
    </div>
  );
}

export function MasterTable({
  minWidth,
  head,
  children,
}: {
  minWidth?: number;
  head: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="overflow-x-auto border border-[#e4d9c8] bg-[#fbf8f1]">
      <table className="w-full border-collapse text-left text-[13px]" style={{ minWidth: minWidth || 720 }}>
        <thead>
          <tr className="bg-[#f2ece4] text-[11px] font-semibold uppercase tracking-[0.08em] text-[#776f63]">
            {head}
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}

export function MasterTh({ children, className = "" }: { children?: ReactNode; className?: string }) {
  return <th className={`px-3 py-2.5 font-semibold ${className}`}>{children}</th>;
}

export function MasterTableRow({
  selected,
  onClick,
  onDoubleClick,
  children,
}: {
  selected?: boolean;
  onClick?: () => void;
  onDoubleClick?: () => void;
  children: ReactNode;
}) {
  return (
    <tr
      onClick={onClick}
      onDoubleClick={onDoubleClick}
      className={`cursor-pointer border-t border-[#e4d9c8] ${
        selected ? "bg-[#eaf1ea]" : "bg-[#fbf8f1] hover:bg-[#f4ecdd]"
      }`}
    >
      {children}
    </tr>
  );
}

export function MasterTd({ children, className = "" }: { children?: ReactNode; className?: string }) {
  return <td className={`px-3 py-2.5 align-top text-[#213629] ${className}`}>{children}</td>;
}

export function MasterVisualMarker({
  name,
  imageUrl,
}: {
  name: string;
  imageUrl?: string | null;
}) {
  if (imageUrl) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img src={imageUrl} alt="" className="h-8 w-8 object-cover" />
    );
  }
  return (
    <span className={`inline-flex h-8 w-8 items-center justify-center text-[11px] font-bold text-white ${markerColorFor(name)}`}>
      {masterInitials(name)}
    </span>
  );
}

export function MasterStatusBadge({
  children,
  tone = "neutral",
}: {
  children: ReactNode;
  tone?: "ok" | "warn" | "danger" | "neutral" | "info" | "raw" | "semi" | "finished" | "service";
}) {
  const tones: Record<string, string> = {
    ok: "bg-[#e8f2ea] text-[#2f6b45]",
    warn: "bg-[#f6efdf] text-[#8a6a28]",
    danger: "bg-[#f3e8e5] text-[#8a4a42]",
    neutral: "bg-[#eee8dc] text-muted",
    info: "bg-[#ece6f4] text-[#5b4578]",
    raw: "bg-[#eee8dc] text-[#5c554c]",
    semi: "bg-[#ece6f4] text-[#5b4578]",
    finished: "bg-[#e8f2ea] text-[#2f6b45]",
    service: "bg-[#e7eef6] text-[#3d5a7a]",
  };
  return (
    <span className={`inline-flex items-center rounded px-1.5 py-0.5 text-[10px] font-medium ${tones[tone] || tones.neutral}`}>
      {children}
    </span>
  );
}

export function MasterIssueBadge({ issue, more = 0 }: { issue: MasterIssue; more?: number }) {
  const icon =
    issue.tone === "ok" ? "✓" : issue.tone === "danger" || issue.tone === "warn" || issue.tone === "info" ? "⚠" : "·";
  const color =
    issue.tone === "ok"
      ? "text-[#2f6b45]"
      : issue.tone === "danger"
        ? "text-[#8a4a42]"
        : issue.tone === "warn"
          ? "text-[#8a6a28]"
          : issue.tone === "info"
            ? "text-[#5b4578]"
            : "text-muted";
  return (
    <div className="min-w-0">
      <p className={`flex items-center gap-1 text-[12px] font-medium ${color}`}>
        <span aria-hidden className="opacity-80">{icon}</span>
        <span className="truncate">{issue.label}</span>
      </p>
      {more > 0 ? <p className="mt-0.5 text-[11px] font-medium text-[#aca397]">+{more} more</p> : null}
    </div>
  );
}

export function MasterContextPanel({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  return (
    <div className="flex h-full min-h-[520px] flex-col">
      <header className="flex items-center justify-between border-b border-[#e4d9c8] px-3.5 py-2.5">
        <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-[#776f63]">{title}</p>
        <button type="button" onClick={onClose} className="text-[#aca397] hover:text-[#213629]" aria-label="Close context">
          <X size={16} />
        </button>
      </header>
      <div className="flex-1 overflow-y-auto px-3.5 py-3">{children}</div>
    </div>
  );
}

export function MasterContextSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mb-4">
      <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-[0.1em] text-[#776f63]">{title}</p>
      {children}
    </section>
  );
}

export function MasterInfoRows({ rows }: { rows: Array<[string, ReactNode]> }) {
  return (
    <dl className="grid gap-1.5">
      {rows.map(([label, value]) => (
        <div key={label} className="grid grid-cols-[110px_minmax(0,1fr)] gap-2 text-[13px]">
          <dt className="text-[#776f63]">{label}</dt>
          <dd className="min-w-0 font-medium text-[#213629]">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

export function MasterNeedsAttention({ issues }: { issues: MasterIssue[] }) {
  if (!issues.length) return null;
  return (
    <div className="mb-4 border border-[#e8d5a0] bg-[#fbf6e8] px-2.5 py-2">
      <p className="mb-1 text-[10px] font-semibold uppercase tracking-[0.08em] text-[#8a6a28]">Needs attention</p>
      <ul className="grid gap-0.5 text-[12px] font-medium text-[#7a5a18]">
        {issues.map((issue) => (
          <li key={issue.label}>• {issue.label}</li>
        ))}
      </ul>
    </div>
  );
}

export function MasterPrimaryButton({ children, ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { children: ReactNode }) {
  return (
    <button
      type="button"
      {...props}
      className={`inline-flex h-[34px] w-full items-center justify-center bg-[#17452f] px-3 text-[13px] font-semibold text-white hover:bg-sageDark disabled:cursor-not-allowed disabled:bg-muted ${props.className || ""}`}
    >
      {children}
    </button>
  );
}

export function MasterSecondaryButton({ children, ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { children: ReactNode }) {
  return (
    <button
      type="button"
      {...props}
      className={`inline-flex h-[34px] flex-1 items-center justify-center border border-[#e4d9c8] bg-[#fbf8f1] px-2.5 text-[13px] font-semibold text-muted hover:border-[#cbbda8] hover:text-ink disabled:opacity-50 ${props.className || ""}`}
    >
      {children}
    </button>
  );
}

export function MasterAddDrawer({
  open,
  title,
  onClose,
  children,
  footer,
}: {
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-[60] flex justify-end">
      <button type="button" className="absolute inset-0 bg-[#213629]/25" aria-label="Close drawer" onClick={onClose} />
      <aside className="relative z-10 flex h-full w-full max-w-md flex-col border-l border-[#e4d9c8] bg-[#fbf8f1] shadow-[-8px_0_24px_rgba(33,54,41,0.08)]">
        <header className="flex items-center justify-between border-b border-[#e4d9c8] px-4 py-3">
          <h2 className="text-base font-bold text-[#213629]">{title}</h2>
          <button type="button" onClick={onClose} className="text-[#aca397] hover:text-[#213629]" aria-label="Close">
            <X size={18} />
          </button>
        </header>
        <div className="flex-1 overflow-y-auto px-4 py-4">{children}</div>
        {footer ? <footer className="border-t border-[#e4d9c8] px-4 py-3">{footer}</footer> : null}
      </aside>
    </div>
  );
}

export function MasterField({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <label className="mb-3 grid gap-1 text-[11px] font-semibold uppercase tracking-[0.08em] text-[#776f63]">
      {label}
      {children}
    </label>
  );
}

export const masterInputClass =
  "h-[34px] w-full border border-[#e4d9c8] bg-[#fbf8f1] px-2.5 text-[13px] font-medium normal-case tracking-normal text-ink outline-none focus:border-sage focus:ring-1 focus:ring-sage/20";

export function EmptyMasterState({ children }: { children: ReactNode }) {
  return (
    <div className="border border-dashed border-[#e4d9c8] bg-[#fbf8f1] px-4 py-10 text-center text-sm font-medium text-[#776f63]">
      {children}
    </div>
  );
}

export function PreferenceChips({ values }: { values: string[] }) {
  if (!values.length) {
    return <span className="text-[12px] italic text-[#aca397]">Not captured</span>;
  }
  return (
    <div className="flex flex-wrap gap-1">
      {values.slice(0, 4).map((value) => (
        <span key={value} className="rounded bg-[#eee8dc] px-1.5 py-0.5 text-[11px] font-medium text-[#5c554c]">
          {value}
        </span>
      ))}
    </div>
  );
}
