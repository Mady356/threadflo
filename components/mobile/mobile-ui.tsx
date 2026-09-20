"use client";

import type { ButtonHTMLAttributes, InputHTMLAttributes, ReactNode, SelectHTMLAttributes } from "react";
import { Loader2, ScanLine, Search } from "lucide-react";
import { itemInitials, type MobileResolvedItem } from "@/lib/mobile/resolve-item";

/** Soft surface tokens for mobile Worker OS */
export const m = {
  radius: "rounded-2xl",
  radiusSm: "rounded-xl",
  surface: "bg-[#fbf8f1]",
  surfaceRaised: "bg-white",
  ink: "text-ink",
  muted: "text-muted",
  press: "active:scale-[0.98] transition-transform duration-100",
};

export function MobileFormShell({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <div className={`grid gap-5 ${className}`}>{children}</div>;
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
    <header className="flex items-center gap-3">
      {onBack ? (
        <button
          type="button"
          onClick={onBack}
          className={`inline-flex h-10 items-center px-1 text-sm font-medium text-sageDark ${m.press}`}
        >
          ← Back
        </button>
      ) : null}
      <div className="min-w-0 flex-1">
        <h1 className="text-[20px] font-semibold leading-tight text-ink">{title}</h1>
        {subtitle ? <p className="mt-0.5 text-[13px] font-medium text-muted">{subtitle}</p> : null}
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
    <section className={`grid gap-2.5 ${className}`}>
      {title ? <p className="text-[13px] font-medium text-muted">{title}</p> : null}
      {children}
    </section>
  );
}

export function MobileField({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="grid gap-1.5">
      <span className="text-[13px] font-medium text-muted">{label}</span>
      {children}
    </label>
  );
}

export function MobileInput(props: InputHTMLAttributes<HTMLInputElement>) {
  return (
    <input
      {...props}
      className={`h-12 w-full rounded-xl border-0 bg-white px-3.5 text-[16px] font-medium text-ink shadow-[inset_0_0_0_1px_#e8dfd0] outline-none transition focus:shadow-[inset_0_0_0_1.5px_#3F6F5A] ${props.className || ""}`}
    />
  );
}

export function MobileSelect(props: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select
      {...props}
      className={`h-12 w-full appearance-none rounded-xl border-0 bg-white px-3.5 text-[16px] font-medium text-ink shadow-[inset_0_0_0_1px_#e8dfd0] outline-none transition focus:shadow-[inset_0_0_0_1.5px_#3F6F5A] ${props.className || ""}`}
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
      className={`inline-flex h-12 items-center justify-center gap-2 rounded-2xl bg-sage px-5 text-[15px] font-semibold text-white shadow-sm disabled:opacity-40 ${m.press} ${props.className || ""}`}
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
      className={`inline-flex h-12 items-center justify-center gap-2 rounded-2xl bg-white px-4 text-[14px] font-semibold text-ink shadow-[inset_0_0_0_1px_#e8dfd0] disabled:opacity-40 ${m.press} ${props.className || ""}`}
    >
      {children}
    </button>
  );
}

export function MobileStatusBanner({ children, tone = "info" }: { children: ReactNode; tone?: "info" | "error" | "success" }) {
  const toneClass =
    tone === "error"
      ? "bg-red-50 text-red-800"
      : tone === "success"
        ? "bg-sageSoft text-sageDark"
        : "bg-white text-ink";
  return <p className={`rounded-xl px-3.5 py-2.5 text-[14px] font-medium ${toneClass}`}>{children}</p>;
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
    <div className="inline-flex items-center gap-1 rounded-xl bg-white p-1 shadow-[inset_0_0_0_1px_#e8dfd0]">
      <button
        type="button"
        aria-label="Decrease quantity"
        onClick={() => onChange(Math.max(min, value - 1))}
        className={`grid h-10 w-10 place-items-center rounded-lg text-lg font-semibold text-ink ${m.press}`}
      >
        −
      </button>
      <span className="min-w-[2.75rem] text-center text-[16px] font-semibold text-ink">
        {value}
        {unit ? <span className="ml-1 text-[13px] font-medium text-muted">{unit}</span> : null}
      </span>
      <button
        type="button"
        aria-label="Increase quantity"
        onClick={() => onChange(value + 1)}
        className={`grid h-10 w-10 place-items-center rounded-lg text-lg font-semibold text-ink ${m.press}`}
      >
        +
      </button>
    </div>
  );
}

/** Universal scan / search control — one entry point. */
export function MobileScanSearchBar({
  code,
  onCodeChange,
  onSubmit,
  onScanAttempt,
  placeholder = "Scan or enter item code",
  autoFocus,
}: {
  code: string;
  onCodeChange: (value: string) => void;
  onSubmit: () => void;
  /** Called when user taps the scan (camera) icon. Show errors only from here. */
  onScanAttempt?: () => void;
  placeholder?: string;
  autoFocus?: boolean;
}) {
  return (
    <div className="flex h-12 items-center gap-1 rounded-2xl bg-white pl-1.5 pr-1.5 shadow-[inset_0_0_0_1px_#e8dfd0] focus-within:shadow-[inset_0_0_0_1.5px_#3F6F5A]">
      <button
        type="button"
        aria-label="Scan with camera"
        onClick={() => onScanAttempt?.()}
        className={`grid h-10 w-10 shrink-0 place-items-center rounded-xl text-sageDark ${m.press}`}
      >
        <ScanLine size={18} strokeWidth={2} />
      </button>
      <input
        value={code}
        onChange={(event) => onCodeChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter") onSubmit();
        }}
        placeholder={placeholder}
        inputMode="search"
        autoComplete="off"
        autoFocus={autoFocus}
        className="min-w-0 flex-1 bg-transparent text-[15px] font-medium text-ink outline-none placeholder:text-muted/80"
      />
      <button
        type="button"
        aria-label="Search"
        onClick={onSubmit}
        className={`grid h-10 w-10 shrink-0 place-items-center rounded-xl text-muted hover:text-ink ${m.press}`}
      >
        <Search size={17} strokeWidth={2} />
      </button>
    </div>
  );
}

/** @deprecated Prefer MobileScanSearchBar — kept as thin alias for form contexts */
export function MobileScanInput({
  code,
  onCodeChange,
  onSubmit,
  placeholder = "Scan item",
  onScanAttempt,
}: {
  code: string;
  onCodeChange: (value: string) => void;
  onSubmit: () => void;
  placeholder?: string;
  buttonLabel?: string;
  large?: boolean;
  onScanAttempt?: () => void;
}) {
  return (
    <MobileScanSearchBar
      code={code}
      onCodeChange={onCodeChange}
      onSubmit={onSubmit}
      onScanAttempt={onScanAttempt}
      placeholder={placeholder}
    />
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
      <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-[#f0eadd] font-mono text-[13px] font-semibold text-sageDark">
        {itemInitials(resolved.item.item_name)}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[16px] font-medium leading-snug text-ink">{resolved.item.item_name}</span>
        <span className="mt-0.5 block truncate font-mono text-[12px] text-muted">{resolved.code}</span>
        {meta ? <span className="mt-1 block truncate text-[12px] text-muted">{meta}</span> : null}
      </span>
      {trailing}
    </>
  );

  const surface = selected ? "bg-sageSoft" : "bg-white";

  if (onClick) {
    return (
      <button
        type="button"
        onClick={onClick}
        className={`flex w-full items-start gap-3 rounded-2xl p-3.5 text-left ${surface} ${m.press}`}
      >
        {body}
      </button>
    );
  }

  return <div className={`flex items-start gap-3 rounded-2xl p-3.5 ${surface}`}>{body}</div>;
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
    <div className="grid gap-2.5 rounded-2xl bg-white p-3.5">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <p className="truncate text-[16px] font-medium text-ink">{title}</p>
          {code ? <p className="mt-0.5 font-mono text-[12px] text-muted">{code}</p> : null}
          {subtitle ? <p className="mt-1 text-[12px] font-medium text-muted">{subtitle}</p> : null}
        </div>
        <div className="flex shrink-0 flex-col items-end gap-1">
          {qtyLabel ? <p className="text-[15px] font-semibold text-sageDark">{qtyLabel}</p> : null}
          {onRemove ? (
            <button type="button" onClick={onRemove} className="text-[12px] font-medium text-muted">
              Remove
            </button>
          ) : null}
        </div>
      </div>
      {children}
    </div>
  );
}

/** Fixed action bar sitting above the bottom dock. */
export function MobileStickyFooter({ children }: { children: ReactNode }) {
  return (
    <div className="pointer-events-none fixed inset-x-0 z-20 px-3" style={{ bottom: "calc(4.85rem + env(safe-area-inset-bottom, 0px))" }}>
      <div className="pointer-events-auto mx-auto flex max-w-lg items-center gap-3 rounded-2xl bg-[#fbf8f1]/95 px-3 py-2.5 shadow-[0_-4px_24px_rgba(33,30,25,0.06)] backdrop-blur">
        {children}
      </div>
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
        <h2 className="text-[17px] font-semibold text-ink">{title}</h2>
        {summary ? <p className="mt-1 text-[13px] font-medium text-muted">{summary}</p> : null}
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
    <div className="grid gap-5 py-10 text-center">
      <div className="mx-auto grid h-14 w-14 place-items-center rounded-full bg-sageSoft text-2xl font-semibold text-sageDark">✓</div>
      <div>
        <h2 className="text-[22px] font-semibold text-ink">{title}</h2>
        {detail ? <p className="mt-2 text-[14px] font-medium text-muted">{detail}</p> : null}
      </div>
      <div className="grid gap-2">
        <MobilePrimaryButton type="button" onClick={onPrimary} className="w-full">
          {primaryLabel}
        </MobilePrimaryButton>
        {secondaryLabel && onSecondary ? (
          <MobileSecondaryButton type="button" onClick={onSecondary} className="w-full">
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
    <div className="grid gap-2.5 rounded-2xl bg-white p-4">
      {rows.map((row) => (
        <div key={row.label} className="flex items-center justify-between text-[14px]">
          <span className="font-medium text-muted">{row.label}</span>
          <span className="font-semibold text-ink">{row.value}</span>
        </div>
      ))}
      <div className="flex items-center justify-between pt-1 text-[17px]">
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
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/25">
      <button type="button" aria-label="Close" className="absolute inset-0" onClick={onClose} />
      <div className="relative z-10 w-full max-w-lg rounded-t-3xl bg-paper px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-3 shadow-[0_-8px_32px_rgba(33,30,25,0.12)]">
        <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-[#e4d9c8]" />
        <div className="mb-4 flex items-center justify-between gap-2">
          <h3 className="text-[17px] font-semibold text-ink">{title}</h3>
          <button type="button" onClick={onClose} className="text-[14px] font-medium text-muted">
            Close
          </button>
        </div>
        {children}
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
            className={`h-11 rounded-xl px-2 text-[12px] font-semibold ${m.press} ${
              active ? "bg-sageSoft text-sageDark" : "bg-white text-muted"
            }`}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}
