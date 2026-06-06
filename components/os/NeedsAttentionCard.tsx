import Link from "next/link";
import { AlertTriangle } from "lucide-react";
export function NeedsAttentionCard({ title, count, href, tone = "warning" }: { title: string; count: number; href: string; tone?: "warning" | "danger" | "active" }) {
  const cls = tone === "danger" ? "text-urgent bg-urgent/5" : tone === "active" ? "text-seekr bg-seekr/10" : "text-ink bg-watch/15";
  return <Link href={href} className={`rounded-2xl p-4 ring-1 ring-ink/5 ${cls}`}><AlertTriangle size={18}/><p className="mt-3 text-3xl font-black">{count}</p><p className="text-sm font-bold">{title}</p></Link>;
}
