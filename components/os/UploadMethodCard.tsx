import type { LucideIcon } from "lucide-react";

export function UploadMethodCard({ title, helper, icon: Icon, onClick }: { title: string; helper: string; icon: LucideIcon; onClick?: () => void }) {
  return <button onClick={onClick} className="flex min-h-24 items-center gap-3 rounded-[22px] bg-white p-4 text-left shadow-satva ring-1 ring-ink/5"><span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-mist text-ink"><Icon size={21}/></span><span><span className="block font-black text-ink">{title}</span><span className="mt-1 block text-sm text-ink/55">{helper}</span></span></button>;
}
