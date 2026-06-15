import { ReactNode } from "react";

export function IndustrySheet({ title, actions, children }: { title: string; actions?: ReactNode; children: ReactNode }) {
  return (
    <section className="overflow-hidden rounded-2xl bg-white shadow-satva ring-1 ring-ink/5">
      <div className="flex min-h-11 flex-wrap items-center justify-between gap-3 bg-ink px-4 py-2 text-white">
        <h3 className="font-heading text-lg font-black">{title}</h3>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
      <div className="p-4">{children}</div>
    </section>
  );
}

export function SheetBlock({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <div className={`rounded-2xl bg-mist/70 p-3 ring-1 ring-ink/10 ${className}`}>{children}</div>;
}

export function SheetField({ label, children, className = "" }: { label: string; children: ReactNode; className?: string }) {
  return (
    <label className={`block text-[11px] font-black uppercase tracking-wide text-ink/45 ${className}`}>
      <span>{label}</span>
      <div className="mt-1">{children}</div>
    </label>
  );
}

export const sheetInputClass = "min-h-9 w-full rounded-lg border border-ink/10 bg-white px-2 text-sm font-bold text-ink outline-none focus:border-ink/30";
export const sheetSelectClass = `${sheetInputClass} appearance-auto`;

export function SheetTabs({ tabs }: { tabs: string[] }) {
  return (
    <div className="flex flex-wrap gap-1 border-t border-ink/10 pt-3">
      {tabs.map((tab) => (
        <span key={tab} className="rounded-lg bg-white px-3 py-2 text-xs font-black text-ink/55 ring-1 ring-ink/10">
          {tab}
        </span>
      ))}
    </div>
  );
}
