import type { LucideIcon } from "lucide-react";

export function UploadMethodCard({ title, helper, icon: Icon, onClick }: { title: string; helper: string; icon: LucideIcon; onClick?: () => void }) {
  return <button onClick={onClick} className="flex min-h-20 items-center gap-3 rounded-2xl bg-white p-3 text-left shadow-canopy ring-1 ring-border/70 transition hover:bg-surface/20"><span className="flex h-10 w-10 items-center justify-center rounded-xl bg-sageSoft text-sageDark"><Icon size={19}/></span><span><span className="block font-semibold text-ink">{title}</span><span className="mt-1 block text-sm text-ink/55">{helper}</span></span></button>;
}
