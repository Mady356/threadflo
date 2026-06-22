import { CheckCircle2, Circle, Clock } from "lucide-react";
import { formatStatusLabel } from "@/lib/os-format";
export function ProductJourneyTimeline({ items }: { items: Array<{ label: string; status?: string; date?: string; meta?: string }> }) {
  return <div className="space-y-0">{items.map((item, i) => <div key={item.label} className="grid grid-cols-[28px_1fr] gap-3"><div className="flex flex-col items-center">{item.status === "done" ? <CheckCircle2 size={18} className="text-sageDark"/> : item.status === "active" ? <Clock size={18} className="text-brass"/> : <Circle size={18} className="text-ink/25"/>}{i < items.length - 1 && <div className="h-10 w-px bg-sage/10"/>}</div><div className="pb-4"><p className="font-black">{item.label}</p><p className="text-sm text-ink/60">{item.meta || formatStatusLabel(item.status)} {item.date ? `· ${item.date}` : ""}</p></div></div>)}</div>;
}
