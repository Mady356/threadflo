import { MessageCircle } from "lucide-react";
export function MessageBoardPreview({ name, last, active, count, onClick }: { name: string; last: string; active?: boolean; count: number; onClick?: () => void }) {
  return <button onClick={onClick} className={`w-full rounded-lg p-3 text-left ring-1 ring-ink/10 ${active ? "bg-ink text-white" : "bg-white text-ink"}`}><div className="flex items-center justify-between gap-3"><div className="flex items-center gap-2"><MessageCircle size={17}/><p className="font-black">{name}</p></div><span className="rounded-full bg-peacock px-2 py-0.5 text-xs font-black text-white">{count}</span></div><p className={`mt-1 line-clamp-1 text-xs ${active ? "text-white/65" : "text-ink/55"}`}>{last}</p></button>;
}
