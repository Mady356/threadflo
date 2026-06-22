"use client";

import { useState } from "react";
import { MessageSquare } from "lucide-react";
import { QuickActionButton } from "@/components/os/QuickActionButton";
import { StatusBadge } from "@/components/os/StatusBadge";
import { useOSStore } from "@/lib/os-store";

export function ContextThread({ productId, boardId, title = "Context Thread" }: { productId?: string; boardId?: string; title?: string }) {
  const s = useOSStore();
  const fallbackBoard = boardId || s.boardMessages.find((m) => productId && m.linked_product_id === productId)?.board_id || s.boards[0]?.id;
  const [text, setText] = useState("Add internal note");
  const messages = s.boardMessages.filter((m) => (productId ? m.linked_product_id === productId || m.board_id === fallbackBoard : m.board_id === fallbackBoard));
  const board = s.boards.find((b) => b.id === fallbackBoard);

  return (
    <section className="rounded-2xl bg-white p-4 shadow-soft ring-1 ring-border">
      <div className="mb-3 flex items-center justify-between gap-3">
        <div>
          <h3 className="font-black">{title}</h3>
          <p className="text-sm text-ink/55">{board?.board_name || "Internal memory"} · private internal notes</p>
        </div>
        <StatusBadge value="contextual" />
      </div>
      <div className="space-y-2">
        {messages.slice(0, 5).map((m, i) => (
          <div key={m.id} className={(i % 2 ? "ml-auto bg-sage text-white" : "bg-sageSoft text-ink") + " max-w-[86%] rounded-2xl p-3"}>
            <p className="text-sm">{m.text || m.message_type}</p>
            {m.linked_product_id && <p className="mt-1 text-xs opacity-70">Linked product note</p>}
          </div>
        ))}
        {messages.length === 0 && <p className="rounded-xl bg-sageSoft p-3 text-sm font-semibold text-ink/55">No contextual notes yet.</p>}
      </div>
      {fallbackBoard && <div className="mt-3 grid gap-2 md:grid-cols-[1fr_auto]">
        <input value={text} onChange={(e) => setText(e.target.value)} className="min-h-11 rounded-md bg-sageSoft px-3 outline-none" />
        <QuickActionButton icon={MessageSquare} onClick={() => s.addBoardMessage(fallbackBoard, text, productId)}>Save Note</QuickActionButton>
      </div>}
    </section>
  );
}
