import { CheckCircle2, Circle } from "lucide-react";

export function SetupProgress({ items }: { items: Array<{ label: string; done: boolean }> }) {
  const complete = items.every((item) => item.done);
  if (complete) return null;
  const count = items.filter((item) => item.done).length;
  return (
    <section className="rounded-[24px] bg-white p-4 shadow-canopy ring-1 ring-border">
      <div className="flex items-center justify-between gap-3">
        <div><h3 className="text-xl font-black text-ink">Finish setup</h3><p className="text-sm text-ink/55">{count} of {items.length} steps complete</p></div>
        <div className="rounded-full bg-sageSoft px-3 py-1 text-sm font-black text-ink">{Math.round((count / items.length) * 100)}%</div>
      </div>
      <div className="mt-4 grid gap-2 md:grid-cols-3">{items.map((item) => <div key={item.label} className="flex items-center gap-2 rounded-xl bg-sageSoft p-3 text-sm font-bold text-ink/70">{item.done ? <CheckCircle2 size={17} className="text-sageDark"/> : <Circle size={17} className="text-muted"/>}{item.label}</div>)}</div>
    </section>
  );
}
