import { ReactNode } from "react";

export function IndustrySheet({ title, actions, children }: { title: string; actions?: ReactNode; children: ReactNode }) {
  return (
    <section className="overflow-hidden rounded-2xl bg-white shadow-canopy ring-1 ring-border/70">
      <div className="flex min-h-10 flex-wrap items-center justify-between gap-3 bg-sage px-3.5 py-2 text-white">
        <h3 className="font-heading text-lg font-semibold">{title}</h3>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
      <div className="p-3">{children}</div>
    </section>
  );
}

export function SheetBlock({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <div className={`rounded-2xl bg-sageSoft/70 p-3 ring-1 ring-border/70 ${className}`}>{children}</div>;
}

export function SheetField({ label, children, className = "" }: { label: string; children: ReactNode; className?: string }) {
  return (
    <label className={`block text-[11px] font-medium uppercase tracking-wide text-ink/45 ${className}`}>
      <span>{label}</span>
      <div className="mt-1">{children}</div>
    </label>
  );
}

export const sheetInputClass = "min-h-9 w-full rounded-lg border border-ink/10 bg-white px-2 text-sm font-medium text-ink outline-none focus:border-ink/30";
export const sheetSelectClass = `${sheetInputClass} appearance-auto`;

export function SheetTabs({ tabs }: { tabs: string[] }) {
  return (
    <div className="flex flex-wrap gap-1 border-t border-ink/10 pt-3">
      {tabs.map((tab) => (
        <span key={tab} className="rounded-lg bg-white px-3 py-1.5 text-xs font-medium text-ink/55 ring-1 ring-border/70">
          {tab}
        </span>
      ))}
    </div>
  );
}
