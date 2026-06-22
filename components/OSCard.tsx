import Link from "next/link";
export function OSCard({ title, subtitle, href, action, tone = "bg-white" }: { title: string; subtitle: string; href?: string; action?: React.ReactNode; tone?: string }) {
  const inner = <div className={`rounded-lg p-4 shadow-soft ring-1 ring-border ${tone}`}><p className="text-lg font-black text-ink">{title}</p><p className="mt-1 text-sm text-ink/65">{subtitle}</p>{action ? <div className="mt-3">{action}</div> : null}</div>;
  return href ? <Link href={href}>{inner}</Link> : inner;
}
export function Pill({ children }: { children: React.ReactNode }) { return <span className="inline-flex rounded-full bg-sageSoft px-2.5 py-1 text-xs font-bold text-ink ring-1 ring-border">{children}</span>; }
