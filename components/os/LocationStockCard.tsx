import { Warehouse } from "lucide-react";
import { StatusBadge } from "@/components/os/StatusBadge";
export function LocationStockCard({ name, type, count, movements, warning }: { name: string; type: string; count: number; movements: string[]; warning?: string }) {
  return <article className="rounded-xl bg-white p-4 shadow-soft ring-1 ring-ink/10"><div className="flex items-start justify-between"><div className="flex gap-3"><div className="flex h-11 w-11 items-center justify-center rounded-lg bg-peacock/10 text-peacock"><Warehouse size={20}/></div><div><p className="font-black">{name}</p><p className="text-sm text-ink/55">{type}</p></div></div><p className="text-2xl font-black">{count}</p></div>{warning && <div className="mt-3"><StatusBadge value={warning}/></div>}<div className="mt-3 space-y-2">{movements.slice(0,3).map((m) => <p key={m} className="rounded-md bg-mist p-2 text-xs font-semibold text-ink/65">{m}</p>)}</div></article>;
}
