import Link from "next/link";
import type { LucideIcon } from "lucide-react";
import { ArrowRight } from "lucide-react";

export function ActionCard({ title, helper, href, icon: Icon, onClick }: { title: string; helper: string; href?: string; icon: LucideIcon; onClick?: () => void }) {
  const inner = <><div className="flex h-10 w-10 items-center justify-center rounded-xl bg-sageSoft text-sageDark"><Icon size={19}/></div><div className="min-w-0 flex-1"><p className="text-base font-semibold text-ink">{title}</p><p className="mt-1 text-sm leading-5 text-ink/55">{helper}</p></div><ArrowRight size={17} className="text-muted"/></>;
  const cls = "flex min-h-24 items-center gap-3 rounded-2xl bg-white p-3 text-left shadow-canopy ring-1 ring-border/70 transition hover:bg-surface/20";
  return href ? <Link href={href} className={cls}>{inner}</Link> : <button onClick={onClick} className={cls}>{inner}</button>;
}
