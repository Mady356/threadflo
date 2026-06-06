import { Inbox } from "lucide-react";
export function EmptyState({ title, body, action }: { title: string; body?: string; action?: React.ReactNode }) {
  return <div className="rounded-lg border border-dashed border-ink/15 bg-white/70 p-6 text-center"><Inbox className="mx-auto text-ink/35"/><p className="mt-3 font-black">{title}</p>{body && <p className="mt-1 text-sm text-ink/55">{body}</p>}{action && <div className="mt-4">{action}</div>}</div>;
}
