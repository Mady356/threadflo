import type { LucideIcon } from "lucide-react";
export function QuickActionButton({ children, onClick, icon: Icon, tone = "dark" }: { children: React.ReactNode; onClick?: () => void; icon?: LucideIcon; tone?: "dark" | "light" | "danger" | "success" | "warning" }) {
  const cls = tone === "dark" ? "bg-ink text-white" : tone === "danger" ? "bg-clay text-white" : tone === "success" ? "bg-leaf text-white" : tone === "warning" ? "bg-marigold text-ink" : "bg-white text-ink ring-1 ring-ink/10";
  return <button onClick={onClick} className={`inline-flex min-h-10 items-center justify-center gap-2 rounded-md px-3 text-sm font-black shadow-sm ${cls}`}>{Icon && <Icon size={16}/>}<span>{children}</span></button>;
}
