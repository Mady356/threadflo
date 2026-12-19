import { businessDateOf } from "@/lib/threadflo/business-calendar";
import { formatStatusLabel } from "@/lib/os-format";
export function ActivityTimeline({ items, dark = false }: { items: Array<{ id: string; action?: string; summary?: string; event_type?: string; created_at: string; source?: string }>; dark?: boolean }) {
  return <div className="space-y-3">{items.map((item) => <div key={item.id} className={dark ? "rounded-lg bg-white/[0.05] p-3 ring-1 ring-white/[0.06]" : "rounded-lg bg-white p-3 ring-1 ring-border"}><p className={dark ? "font-black text-white/90" : "font-black"}>{formatStatusLabel(item.action || item.event_type)}</p><p className={dark ? "text-sm text-white/45" : "text-sm text-ink/60"}>{item.summary || item.source || "Workflow event"} · {businessDateOf(item.created_at)}</p></div>)}</div>;
}
