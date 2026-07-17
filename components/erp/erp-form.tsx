"use client";

/**
 * Shared desktop-ERP form grammar for Satvaseekr operational forms.
 *
 * Grammar (top → bottom):
 *   1. Compact transaction header (ErpFormHeader)
 *   2. Voucher / party field zones (ErpSection + ErpField)
 *   3. Barcode / record lookup bar (BarcodeEntryBar)
 *   4. Full-width editable line-item table (EditableTransactionGrid)
 *   5. Totals / reconciliation row (TransactionTotalsBar)
 *   6. Secondary-detail subtabs (ErpDetailTabs)
 *   7. Charges / particulars table (ChargesAdjustmentGrid)
 *   8. Sticky form-action footer (StickyTransactionFooter)
 *
 * Warm, minimal Satvaseekr identity: subtle borders, small radii, dense tables,
 * little shadow. No SuccessERP blue chrome.
 */

import { ReactNode, useEffect } from "react";
import { Barcode, Search } from "lucide-react";

export const erpInputClass =
  "h-[34px] w-full border border-border bg-card px-2.5 text-[13px] font-medium text-ink outline-none transition placeholder:text-muted/50 focus:border-sage focus:ring-1 focus:ring-sage/20";
export const erpSelectClass = `${erpInputClass} appearance-none bg-[length:14px] bg-[right_0.4rem_center] bg-no-repeat pr-6`;
export const erpCellClass =
  "h-8 w-full border border-transparent bg-transparent px-1.5 text-[13px] font-medium text-ink outline-none transition hover:border-border/60 focus:border-sage focus:bg-card focus:ring-1 focus:ring-sage/20";

/* ---------------------------------------------------------------- shell */

export function ErpFormShell({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-[calc(100vh-9rem)] flex-col overflow-hidden border border-border bg-paper">
      {children}
    </div>
  );
}

export function RecordStatusIndicator({ status }: { status: string }) {
  const tone =
    status === "posted" || status === "confirmed" || status === "saved"
      ? "bg-sage/15 text-sageDark"
      : status === "draft"
        ? "bg-brass/15 text-brass"
        : "bg-surface text-muted";
  return (
    <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${tone}`}>
      {status}
    </span>
  );
}

export function UnsavedChangesIndicator({ dirty }: { dirty: boolean }) {
  if (!dirty) return null;
  return (
    <span className="inline-flex items-center gap-1 text-[11px] font-medium text-brass">
      <span className="h-1.5 w-1.5 rounded-full bg-brass" /> Unsaved
    </span>
  );
}

export function ErpFormHeader({
  title,
  voucherRef,
  status,
  dirty,
  right,
}: {
  title: string;
  voucherRef?: string | null;
  status?: string;
  dirty?: boolean;
  right?: ReactNode;
}) {
  return (
    <header className="flex flex-wrap items-center justify-between gap-3 border-b border-border/70 bg-card/60 px-3.5 py-2">
      <div className="flex items-center gap-2.5">
        <h2 className="font-display text-lg leading-none text-ink">{title}</h2>
        {voucherRef && <span className="rounded-md bg-surface px-2 py-0.5 font-mono text-xs text-muted">{voucherRef}</span>}
        {status && <RecordStatusIndicator status={status} />}
        <UnsavedChangesIndicator dirty={Boolean(dirty)} />
      </div>
      {right && <div className="flex items-center gap-2">{right}</div>}
    </header>
  );
}

/* --------------------------------------------------------------- fields */

export function ErpSection({
  title,
  children,
  className = "",
}: {
  title?: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={`border-b border-border/60 px-3.5 py-3 ${className}`}>
      {title && <p className="mb-2 text-[10px] font-semibold uppercase tracking-[0.12em] text-muted">{title}</p>}
      {children}
    </section>
  );
}

export function ErpField({
  label,
  children,
  className = "",
  hint,
}: {
  label: string;
  children: ReactNode;
  className?: string;
  hint?: string;
}) {
  return (
    <label className={`flex flex-col gap-1 ${className}`}>
      <span className="text-[10px] font-semibold uppercase tracking-wide text-muted">{label}</span>
      {children}
      {hint && <span className="text-[10px] text-muted/80">{hint}</span>}
    </label>
  );
}

/* ------------------------------------------------------------- barcode */

export function BarcodeEntryBar({
  value,
  onChange,
  onSubmit,
  onLookup,
  placeholder = "Scan or type barcode / item code…",
}: {
  value: string;
  onChange: (value: string) => void;
  onSubmit: () => void;
  onLookup?: () => void;
  placeholder?: string;
}) {
  return (
    <div className="flex items-center gap-2 border-b border-border/60 bg-sageSoft/40 px-3.5 py-2">
      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-sageDark">
        <Barcode size={15} /> Barcode <kbd className="rounded bg-card px-1 text-[10px] text-muted ring-1 ring-border/70">F4</kbd>
      </span>
      <div className="relative flex-1">
        <input
          value={value}
          onChange={(event) => onChange(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              onSubmit();
            }
          }}
          placeholder={placeholder}
          className={`${erpInputClass} font-mono`}
          aria-label="Barcode entry"
        />
      </div>
      {onLookup && (
        <button
          type="button"
          onClick={onLookup}
          className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border/70 bg-card px-2.5 text-xs font-semibold text-ink transition hover:bg-surface"
        >
          <Search size={14} /> Lookup
        </button>
      )}
    </div>
  );
}

/* ---------------------------------------------------------------- grid */

export type ErpColumn = {
  key: string;
  label: string;
  align?: "left" | "right" | "center";
  width?: string;
  className?: string;
};

export function EditableTransactionGrid({
  columns,
  minWidth = 1080,
  children,
  footer,
}: {
  columns: ErpColumn[];
  minWidth?: number;
  children: ReactNode;
  footer?: ReactNode;
}) {
  return (
    <div className="flex-1 overflow-auto">
      <table className="w-full border-collapse text-sm" style={{ minWidth }}>
        <thead className="sticky top-0 z-10 bg-surface text-left text-[10px] uppercase tracking-wide text-muted">
          <tr>
            {columns.map((column) => (
              <th
                key={column.key}
                className={`border-b border-border/70 px-2 py-1.5 font-semibold ${
                  column.align === "right" ? "text-right" : column.align === "center" ? "text-center" : "text-left"
                } ${column.className || ""}`}
                style={column.width ? { width: column.width } : undefined}
              >
                {column.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>{children}</tbody>
        {footer && <tfoot>{footer}</tfoot>}
      </table>
    </div>
  );
}

export function TransactionGridCell({
  align = "left",
  className = "",
  children,
}: {
  align?: "left" | "right" | "center";
  className?: string;
  children: ReactNode;
}) {
  return (
    <td
      className={`border-b border-border/40 px-1.5 py-1 align-middle ${
        align === "right" ? "text-right" : align === "center" ? "text-center" : "text-left"
      } ${className}`}
    >
      {children}
    </td>
  );
}

/* -------------------------------------------------------------- totals */

export function TransactionTotalsBar({
  items,
}: {
  items: { label: string; value: string; emphasis?: boolean }[];
}) {
  return (
    <div className="flex flex-wrap items-center justify-end gap-x-6 gap-y-1 border-t border-border/70 bg-card/60 px-3.5 py-2">
      {items.map((item) => (
        <div key={item.label} className="flex items-baseline gap-2">
          <span className="text-[10px] font-semibold uppercase tracking-wide text-muted">{item.label}</span>
          <span className={`font-mono ${item.emphasis ? "text-base font-semibold text-ink" : "text-sm text-ink"}`}>{item.value}</span>
        </div>
      ))}
    </div>
  );
}

/* ------------------------------------------------------------- detail tabs */

export function ErpDetailTabs({
  tabs,
  active,
  onChange,
}: {
  tabs: { key: string; label: string; shortcut?: string }[];
  active: string;
  onChange: (key: string) => void;
}) {
  return (
    <div className="flex flex-wrap gap-1 border-b border-border/60 bg-surface/60 px-3.5 pt-2">
      {tabs.map((tab) => {
        const isActive = tab.key === active;
        return (
          <button
            key={tab.key}
            type="button"
            onClick={() => onChange(tab.key)}
            className={`-mb-px rounded-t-md border-b-2 px-3 py-1.5 text-xs font-semibold transition ${
              isActive
                ? "border-sage bg-paper text-sageDark"
                : "border-transparent text-muted hover:text-ink"
            }`}
          >
            {tab.label}
            {tab.shortcut && <span className="ml-1.5 text-[10px] font-normal text-muted/70">{tab.shortcut}</span>}
          </button>
        );
      })}
    </div>
  );
}

/* --------------------------------------------------------- charges grid */

export type ChargeRow = { id: string; particulars: string; note: string; percent: string; amount: string };

export function ChargesAdjustmentGrid({
  rows,
  onChange,
  onAdd,
  onRemove,
}: {
  rows: ChargeRow[];
  onChange: (id: string, key: keyof ChargeRow, value: string) => void;
  onAdd: () => void;
  onRemove: (id: string) => void;
}) {
  return (
    <div className="overflow-hidden rounded-md border border-border/70">
      <table className="w-full border-collapse text-sm">
        <thead className="bg-surface text-left text-[10px] uppercase tracking-wide text-muted">
          <tr>
            <th className="px-2 py-1.5 font-semibold">Particulars</th>
            <th className="px-2 py-1.5 font-semibold">Note</th>
            <th className="px-2 py-1.5 text-right font-semibold">%</th>
            <th className="px-2 py-1.5 text-right font-semibold">Amt</th>
            <th className="w-8 px-2 py-1.5" />
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.id} className="border-t border-border/40">
              <td className="px-1.5 py-1">
                <input className={erpCellClass} value={row.particulars} onChange={(event) => onChange(row.id, "particulars", event.target.value)} placeholder="Freight / Packing / Round-off…" />
              </td>
              <td className="px-1.5 py-1">
                <input className={erpCellClass} value={row.note} onChange={(event) => onChange(row.id, "note", event.target.value)} />
              </td>
              <td className="px-1.5 py-1">
                <input className={`${erpCellClass} text-right`} inputMode="decimal" value={row.percent} onChange={(event) => onChange(row.id, "percent", event.target.value)} />
              </td>
              <td className="px-1.5 py-1">
                <input className={`${erpCellClass} text-right`} inputMode="decimal" value={row.amount} onChange={(event) => onChange(row.id, "amount", event.target.value)} />
              </td>
              <td className="px-1.5 py-1 text-center">
                <button type="button" onClick={() => onRemove(row.id)} className="text-xs text-muted hover:text-clay" aria-label="Remove charge">✕</button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <button type="button" onClick={onAdd} className="w-full border-t border-border/60 bg-surface/60 py-1.5 text-xs font-semibold text-sageDark transition hover:bg-sageSoft/60">
        + Add charge / adjustment
      </button>
    </div>
  );
}

/* -------------------------------------------------------------- footer */

export function StickyTransactionFooter({ children }: { children: ReactNode }) {
  return (
    <footer className="sticky bottom-0 z-20 flex min-h-12 flex-wrap items-center gap-2 border-t border-border bg-card/95 px-3 py-2 backdrop-blur">
      {children}
    </footer>
  );
}

export function ErpFooterButton({
  onClick,
  children,
  tone = "default",
  disabled,
  type = "button",
}: {
  onClick?: () => void;
  children: ReactNode;
  tone?: "default" | "primary" | "ghost";
  disabled?: boolean;
  type?: "button" | "submit";
}) {
  const styles =
    tone === "primary"
      ? "bg-[#17452f] text-white hover:bg-sageDark"
      : tone === "ghost"
        ? "bg-transparent text-muted hover:text-ink"
        : "border border-border bg-card text-ink hover:bg-surface";
  return (
    <button type={type} onClick={onClick} disabled={disabled} className={`inline-flex h-[34px] items-center gap-1.5 px-3 text-[13px] font-semibold transition disabled:opacity-50 ${styles}`}>
      {children}
    </button>
  );
}

/* ------------------------------------------------------ keyboard hints */

export function FormKeyboardShortcuts({
  shortcuts,
  onSave,
  onNewRow,
}: {
  shortcuts: { keys: string; label: string }[];
  onSave?: () => void;
  onNewRow?: () => void;
}) {
  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
        event.preventDefault();
        onSave?.();
      }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "enter") {
        event.preventDefault();
        onNewRow?.();
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [onSave, onNewRow]);

  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 px-1 text-[10px] text-muted">
      {shortcuts.map((shortcut) => (
        <span key={shortcut.label} className="inline-flex items-center gap-1">
          <kbd className="rounded bg-surface px-1 py-0.5 font-mono ring-1 ring-border/70">{shortcut.keys}</kbd>
          {shortcut.label}
        </span>
      ))}
    </div>
  );
}
