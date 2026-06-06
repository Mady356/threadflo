"use client";

import { useState } from "react";
import { MessageCircle, Mic, Paperclip, Search } from "lucide-react";
import { ContextThread } from "@/components/os/ContextThread";
import { MessageBoardPreview } from "@/components/os/MessageBoardPreview";
import { QuickActionButton } from "@/components/os/QuickActionButton";
import { StatusBadge } from "@/components/os/StatusBadge";
import { WorkspaceHeader } from "@/components/os/WorkspaceHeader";
import { formatHumanLabel } from "@/lib/os-format";
import { useOSStore } from "@/lib/os-store";

const tabs = ["all", "suppliers", "karigars", "customers", "internal"] as const;
type MessageTab = typeof tabs[number];

export default function MessagesPage() {
  const s = useOSStore();
  const [tab, setTab] = useState<MessageTab>("all");
  const [boardId, setBoardId] = useState(s.boards[0]?.id || "");
  const board = s.boards.find((b) => b.id === boardId) || s.boards[0];
  const party = board ? s.parties.find((p) => p.id === board.external_party_id) : null;
  const boards = s.boards.filter((b) => {
    const p = s.parties.find((x) => x.id === b.external_party_id);
    if (tab === "all") return true;
    if (tab === "internal") return b.board_type === "internal";
    if (tab === "suppliers") return p?.party_type === "supplier";
    if (tab === "karigars") return ["karigar", "tailor", "dyer", "finisher"].includes(p?.party_type || "");
    return p?.party_type === "customer";
  });

  return (
    <div>
      <WorkspaceHeader title="Messages" purpose="Business-context communication linked to products, purchases, jobs, sales, and profiles." icon={MessageCircle} metrics={[
        { label: "Threads", value: s.boards.length, tone: "active" },
        { label: "Supplier", value: s.parties.filter((p) => p.party_type === "supplier").length, tone: "warning" },
        { label: "Karigar", value: s.parties.filter((p) => ["karigar","tailor","dyer","finisher"].includes(p.party_type)).length, tone: "success" },
        { label: "Messages", value: s.boardMessages.length, tone: "neutral" },
      ]} />
      <div className="mb-4 flex flex-wrap gap-2">{tabs.map((x) => <button key={x} onClick={() => setTab(x)} className={(tab === x ? "bg-ink text-white" : "bg-white text-ink ring-1 ring-ink/10") + " min-h-10 rounded-full px-4 text-sm font-black"}>{formatHumanLabel(x)}</button>)}</div>

      <section className="grid gap-4 lg:grid-cols-[320px_1fr_280px]">
        <aside className="space-y-2 rounded-2xl bg-white p-3 shadow-satva ring-1 ring-ink/5">
          <div className="flex items-center gap-2 rounded-2xl bg-mist px-3 py-2 text-sm text-ink/50"><Search size={16} /> Search relationship memory</div>
          {boards.map((b) => {
            const p = s.parties.find((x) => x.id === b.external_party_id);
            const last = s.boardMessages.find((m) => m.board_id === b.id);
            return <MessageBoardPreview key={b.id} name={b.board_name} last={`${formatHumanLabel(p?.party_type || "internal")} · ${last?.text || "No messages yet"}`} count={s.boardMessages.filter((m) => m.board_id === b.id).length} active={b.id === board?.id} onClick={() => setBoardId(b.id)} />;
          })}
        </aside>

        <main className="min-h-[560px] rounded-2xl bg-white p-4 shadow-satva ring-1 ring-ink/5">
          <div className="mb-4 flex items-start justify-between border-b border-ink/10 pb-3">
            <div><h3 className="text-xl font-black text-ink">{board?.board_name || "Thread"}</h3><p className="text-sm text-ink/55">{party?.phone || "Internal"} · {party?.location || "No location"}</p></div>
            <StatusBadge value={board?.visibility || "private_internal"} />
          </div>
          <ContextThread boardId={board?.id} title="Conversation" />
          <div className="mt-4 flex items-center gap-2 rounded-2xl bg-mist p-2">
            <button className="flex h-10 w-10 items-center justify-center rounded-full bg-white text-ink"><Paperclip size={18} /></button>
            <input className="min-h-10 flex-1 bg-transparent px-2 text-sm outline-none" placeholder="Write a note, paste a message, or describe a photo..." />
            <button className="flex h-10 w-10 items-center justify-center rounded-full bg-white text-ink"><Mic size={18} /></button>
          </div>
        </main>

        <aside className="space-y-3 rounded-2xl bg-white p-4 shadow-satva ring-1 ring-ink/5">
          <h3 className="font-black text-ink">Linked context</h3>
          <p className="text-sm text-ink/55">{party?.name || "Internal thread"} keeps its relationship memory here. External parties do not see this board.</p>
          {["Link product", "Create purchase", "Create job issue", "Note rate", "Mark delivery issue"].map((x) => <QuickActionButton key={x} tone="light">{x}</QuickActionButton>)}
        </aside>
      </section>
    </div>
  );
}
