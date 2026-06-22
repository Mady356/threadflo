import { EmptyState } from "@/components/os/EmptyState";
export function WorkflowStageColumn({ title, count, children }: { title: string; count: number; children?: React.ReactNode }) {
  return <section className="min-h-[420px] rounded-xl bg-white p-3 shadow-soft ring-1 ring-border"><div className="mb-3 flex items-center justify-between"><h3 className="font-black">{title}</h3><span className="rounded-full bg-sageSoft px-2.5 py-1 text-xs font-black">{count}</span></div><div className="space-y-3">{count ? children : <EmptyState title={`No products in ${title}`} body="Nothing stuck here right now."/>}</div></section>;
}
