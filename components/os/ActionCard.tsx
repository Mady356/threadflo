import Link from "next/link";
import type { LucideIcon } from "lucide-react";
import { ArrowRight } from "lucide-react";

export function ActionCard({ title, helper, href, icon: Icon, onClick }: { title: string; helper: string; href?: string; icon: LucideIcon; onClick?: () => void }) {
  const inner = <><div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-mist text-ink"><Icon size={22}/></div><div className="min-w-0 flex-1"><p className="text-lg font-black text-ink">{title}</p><p className="mt-1 text-sm leading-5 text-ink/55">{helper}</p></div><ArrowRight size={18} className="text-seekr"/></>;
  const cls = "flex min-h-32 items-center gap-4 rounded-[24px] bg-white p-4 text-left shadow-satva ring-1 ring-ink/5 transition hover:-translate-y-0.5 hover:shadow-soft";
  return href ? <Link href={href} className={cls}>{inner}</Link> : <button onClick={onClick} className={cls}>{inner}</button>;
}
