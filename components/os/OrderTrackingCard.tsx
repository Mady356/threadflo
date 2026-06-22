import { MessageSquareText } from "lucide-react";
import { StatusBadge } from "@/components/os/StatusBadge";
import { QuickActionButton } from "@/components/os/QuickActionButton";
export function OrderTrackingCard({ title, subtitle, status, preview, children }: { title: string; subtitle: string; status: string; preview: string; children?: React.ReactNode }) {
  return <article className="rounded-lg bg-white p-4 shadow-sm ring-1 ring-border"><div className="flex items-start justify-between gap-3"><div><p className="font-black">{title}</p><p className="text-sm text-ink/60">{subtitle}</p></div><StatusBadge value={status}/></div><div className="mt-3 rounded-md bg-sageSoft p-3 text-sm text-ink/70"><MessageSquareText className="mb-2" size={16}/>{preview}</div>{children && <div className="mt-3">{children}</div>}</article>;
}
