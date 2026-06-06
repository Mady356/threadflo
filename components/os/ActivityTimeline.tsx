import { formatStatusLabel } from "@/lib/os-format";
export function ActivityTimeline({ items }: { items: Array<{ id: string; action?: string; summary?: string; event_type?: string; created_at: string; source?: string }> }) {
  return <div className="space-y-3">{items.map((item) => <div key={item.id} className="rounded-lg bg-white p-3 ring-1 ring-ink/10"><p className="font-black">{formatStatusLabel(item.action || item.event_type)}</p><p className="text-sm text-ink/60">{item.summary || item.source || "Workflow event"} · {item.created_at.slice(0,10)}</p></div>)}</div>;
}
