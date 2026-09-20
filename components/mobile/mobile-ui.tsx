"use client";

import type { ButtonHTMLAttributes, InputHTMLAttributes, ReactNode, SelectHTMLAttributes } from "react";
import { Loader2 } from "lucide-react";
import { itemInitials, type MobileResolvedItem } from "@/lib/mobile/resolve-item";

export const mobileTouch = "min-h-11 min-w-11";

export function MobileFormShell({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <div className={`grid gap-4 ${className}`}>{children}</div>;
}

export function MobileFormHeader({
  title,
  subtitle,
  onBack,
}: {
  title: string;
  subtitle?: string;
  onBack?: () => void;
}) {
  return (
    <header className="flex items-start gap-2">
      {onBack ? (
        <button
          type="button"
          onClick={onBack}
          className="mt-0.5 inline-flex h-11 items-center border border-[#d8cdbc] bg-white px-3 text-sm font-semibold text-ink"
        >
          Back
        </button>
      ) : null}
      <div className="min-w-0 flex-1">
        <h1 className="text-lg font-semibold text-ink">{title}</h1>
        {subtitle ? <p className="mt-0.5 text-sm font-medium text-muted">{subtitle}</p> : null}
      </div>
    </header>
  );
}

export function MobileFormSection({
  title,
  children,
  className = "",
}: {
  title?: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={`grid gap-2 ${className}`}>
      {title ? <p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-muted">{title}</p> : null}
      {children}
    </section>
  );
}

export function MobileField({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="grid gap-1.5">
      <span className="text-[11px] font-semibold uppercase tracking-[0.08em] text-muted">{label}</span>
      {children}
    </label>
  );
}

export function MobileInput(props: InputHTMLAttributes<HTMLInputElement>) {
  return (
    <input
      {...props}
      className={`h-12 w-full border border-[#d8cdbc] bg-white px-3 text-[16px] font-medium text-ink outline-none focus:border-sage ${props.className || ""}`}
    />
  );
}

export function MobileSelect(props: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select
      {...props}
      className={`h-12 w-full border border-[#d8cdbc] bg-white px-3 text-[16px] font-medium text-ink outline-none focus:border-sage ${props.className || ""}`}
    />
  );
}

export function MobilePrimaryButton({
  children,
  loading,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { children: ReactNode; loading?: boolean }) {
  return (
    <button
      {...props}
      disabled={props.disabled || loading}
      className={`inline-flex h-12 items-center justify-center gap-2 bg-sage px-4 text-sm font-semibold text-white disabled:opacity-45 ${props.className || ""}`}
    >
      {loading ? <Loader2 size={16} className="animate-spin" /> : null}
      {children}
    </button>
  );
}

export function MobileSecondaryButton({
  children,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { children: ReactNode }) {
  return (
    <button
      {...props}
      className={`inline-flex h-12 items-center justify-center gap-2 border border-[#d8cdbc] bg-white px-4 text-sm font-semibold text-ink disabled:opacity-45 ${props.className || ""}`}
    >
      {children}
    </button>
  );
}

export function MobileStatusBanner({ children, tone = "info" }: { children: ReactNode; tone?: "info" | "error" | "success" }) {
  const toneClass =
    tone === "error"
      ? "border-red-200 bg-red-50 text-red-800"
      : tone === "success"
        ? "border-sage/30 bg-sageSoft text-sageDark"
        : "border-[#e4d9c8] bg-white text-sageDark";
  return <p className={`border px-3 py-2.5 text-sm font-semibold ${toneClass}`}>{children}</p>;
}

export function MobileQtyStepper({
  value,
  onChange,
  unit,
  min = 1,
}: {
  value: number;
  onChange: (next: number) => void;
  unit?: string;
  min?: number;
}) {
  return (
    <div className="inline-flex items-center gap-2">
      <button
        type="button"
        aria-label="Decrease quantity"
        onClick={() => onChange(Math.max(min, value - 1))}
        className="grid h-11 w-11 place-items-center border border-[#d8cdbc] bg-white text-lg font-semibold text-ink"
      >
        −
      </button>
      <span className="min-w-[3rem] text-center text-base font-semibold text-ink">
        {value}
        {unit ? <span className="ml-1 text-sm font-medium text-muted">{unit}</span> : null}
      </span>
      <button
        type="button"
        aria-label="Increase quantity"
        onClick={() => onChange(value + 1)}
        className="grid h-11 w-11 place-items-center border border-[#d8cdbc] bg-white text-lg font-semibold text-ink"
      >
        +
      </button>
    </div>
  );
}

export function MobileItemCard({
  resolved,
  meta,
  onClick,
  selected,
  trailing,
}: {
  resolved: MobileResolvedItem;
  meta?: string;
  onClick?: () => void;
  selected?: boolean;
  trailing?: ReactNode;
}) {
  const body = (
    <>
      <span className="flex h-12 w-12 shrink-0 items-center justify-center bg-[#f0eadd] font-mono text-sm font-semibold text-sageDark">
        {itemInitials(resolved.item.item_name)}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-semibold text-ink">{resolved.item.item_name}</span>
        <span className="block truncate font-mono text-[12px] text-muted">{resolved.code}</span>
        <span className="mt-1 block truncate text-[12px] text-muted">
          {meta || `${resolved.qtyOnHand} ${resolved.unit} · ${resolved.statusLabel}`}
        </span>
      </span>
      {trailing}
    </>
  );

  if (onClick) {
    return (
      <button
        type="button"
        onClick={onClick}
        className={`flex w-full items-start gap-3 border p-3 text-left ${selected ? "border-sage bg-sageSoft" : "border-[#e4d9c8] bg-white"}`}
      >
        {body}
      </button>
    );
  }

  return <div className={`flex items-start gap-3 border border-[#e4d9c8] bg-white p-3 ${selected ? "border-sage bg-sageSoft" : ""}`}>{body}</div>;
}

export function MobileLineItemCard({
  title,
  code,
  subtitle,
  qtyLabel,
  onRemove,
  children,
}: {
  title: string;
  code?: string;
  subtitle?: string;
  qtyLabel?: string;
  onRemove?: () => void;
  children?: ReactNode;
}) {
  return (
    <div className="grid gap-2 border border-[#e4d9c8] bg-white p-3">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="truncate text-sm font-semibold text-ink">{title}</p>
          {code ? <p className="font-mono text-xs text-muted">{code}</p> : null}
          {subtitle ? <p className="mt-1 text-xs font-medium text-muted">{subtitle}</p> : null}
          {qtyLabel ? <p className="mt-1 text-sm font-semibold text-sageDark">{qtyLabel}</p> : null}
        </div>
        {onRemove ? (
          <button type="button" onClick={onRemove} className="text-xs font-semibold text-muted underline">
            Remove
          </button>
        ) : null}
      </div>
      {children}
    </div>
  );
}

export function MobileStickyFooter({ children }: { children: ReactNode }) {
  return (
    <div className="sticky bottom-0 z-10 -mx-3 border-t border-[#e4d9c8] bg-paper/95 px-3 py-3 backdrop-blur supports-[padding:max(0px)]:pb-[max(0.75rem,env(safe-area-inset-bottom))]">
      {children}
    </div>
  );
}

export function MobileReviewScreen({
  title,
  summary,
  children,
}: {
  title: string;
  summary?: string;
  children: ReactNode;
}) {
  return (
    <div className="grid gap-3">
      <div>
        <h2 className="text-base font-semibold text-ink">{title}</h2>
        {summary ? <p className="mt-1 text-sm font-medium text-muted">{summary}</p> : null}
      </div>
      {children}
    </div>
  );
}

export function MobileSuccessScreen({
  title,
  detail,
  primaryLabel,
  onPrimary,
  secondaryLabel,
  onSecondary,
}: {
  title: string;
  detail?: string;
  primaryLabel: string;
  onPrimary: () => void;
  secondaryLabel?: string;
  onSecondary?: () => void;
}) {
  return (
    <div className="grid gap-4 py-6 text-center">
      <div className="mx-auto grid h-14 w-14 place-items-center rounded-full bg-sageSoft text-2xl font-semibold text-sageDark">✓</div>
      <div>
        <h2 className="text-xl font-semibold text-ink">{title}</h2>
        {detail ? <p className="mt-2 text-sm font-medium text-muted">{detail}</p> : null}
      </div>
      <div className="grid gap-2">
        <MobilePrimaryButton type="button" onClick={onPrimary}>
          {primaryLabel}
        </MobilePrimaryButton>
        {secondaryLabel && onSecondary ? (
          <MobileSecondaryButton type="button" onClick={onSecondary}>
            {secondaryLabel}
          </MobileSecondaryButton>
        ) : null}
      </div>
    </div>
  );
}

export function MobileAmountSummary({
  rows,
  totalLabel,
  totalValue,
}: {
  rows: Array<{ label: string; value: string }>;
  totalLabel: string;
  totalValue: string;
}) {
  return (
    <div className="grid gap-2 border border-[#e4d9c8] bg-white p-3">
      {rows.map((row) => (
        <div key={row.label} className="flex items-center justify-between text-sm">
          <span className="font-medium text-muted">{row.label}</span>
          <span className="font-semibold text-ink">{row.value}</span>
        </div>
      ))}
      <div className="flex items-center justify-between border-t border-[#e4d9c8] pt-2 text-base">
        <span className="font-semibold text-ink">{totalLabel}</span>
        <span className="font-semibold text-sageDark">{totalValue}</span>
      </div>
    </div>
  );
}

export function MobileBottomSheet({
  open,
  title,
  onClose,
  children,
}: {
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/30 p-0 sm:items-center sm:p-4">
      <button type="button" aria-label="Close" className="absolute inset-0" onClick={onClose} />
      <div className="relative z-10 w-full max-w-md border border-[#d8cdbc] bg-paper p-4 shadow-soft">
        <div className="mb-3 flex items-center justify-between gap-2">
          <h3 className="text-base font-semibold text-ink">{title}</h3>
          <button type="button" onClick={onClose} className="text-sm font-semibold text-muted">
            Close
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

export function MobileScanInput({
  code,
  onCodeChange,
  onSubmit,
  placeholder = "Barcode or item code",
  buttonLabel = "Find",
  large,
}: {
  code: string;
  onCodeChange: (value: string) => void;
  onSubmit: () => void;
  placeholder?: string;
  buttonLabel?: string;
  large?: boolean;
}) {
  return (
    <div className={`grid gap-2 ${large ? "rounded-sm border border-dashed border-[#d8cdbc] bg-white p-4" : ""}`}>
      {large ? <p className="text-center text-sm font-semibold text-ink">Scan or enter item code</p> : null}
      <div className="flex gap-2">
        <MobileInput
          value={code}
          onChange={(event) => onCodeChange(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") onSubmit();
          }}
          placeholder={placeholder}
          inputMode="search"
          autoComplete="off"
          className="min-w-0 flex-1"
        />
        <MobileSecondaryButton type="button" onClick={onSubmit} className="shrink-0 px-3">
          {buttonLabel}
        </MobileSecondaryButton>
      </div>
    </div>
  );
}

export function MobileEntityPicker({
  label,
  value,
  onChange,
  options,
  placeholder = "Select",
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: Array<{ id: string; label: string }>;
  placeholder?: string;
}) {
  return (
    <MobileField label={label}>
      <MobileSelect value={value} onChange={(event) => onChange(event.target.value)}>
        <option value="">{placeholder}</option>
        {options.map((option) => (
          <option key={option.id} value={option.id}>
            {option.label}
          </option>
        ))}
      </MobileSelect>
    </MobileField>
  );
}

export function MobileStatusSelector({
  value,
  onChange,
  options,
}: {
  value: string;
  onChange: (value: string) => void;
  options: Array<{ id: string; label: string }>;
}) {
  return (
    <div className="grid grid-cols-3 gap-2">
      {options.map((option) => {
        const active = value === option.id;
        return (
          <button
            key={option.id}
            type="button"
            onClick={() => onChange(option.id)}
            className={`h-12 border px-2 text-xs font-semibold ${active ? "border-sage bg-sageSoft text-sageDark" : "border-[#d8cdbc] bg-white text-muted"}`}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}
