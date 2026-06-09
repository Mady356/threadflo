"use client";

import { useMemo, useState } from "react";
import type { FormEvent } from "react";
import { Camera, CheckCheck, MoreVertical, Paperclip, Phone, Search, Send, Smile, Video } from "lucide-react";
import { formatHumanLabel } from "@/lib/os-format";
import { useOSStore } from "@/lib/os-store";

const initialsFor = (name: string) => name.split(/\s+/).map((part) => part[0]).join("").slice(0, 2).toUpperCase();

const chatTime = (value?: string | null) => {
  if (!value) return "";
  return new Intl.DateTimeFormat("en-IN", { hour: "numeric", minute: "2-digit" }).format(new Date(value));
};

export default function MessagesPage() {
  const s = useOSStore();
  const [boardId, setBoardId] = useState(s.boards[0]?.id || "");
  const [draft, setDraft] = useState("");
  const board = s.boards.find((b) => b.id === boardId) || s.boards[0];
  const party = board ? s.parties.find((p) => p.id === board.external_party_id) : null;

  const messages = useMemo(
    () => s.boardMessages.filter((m) => m.board_id === board?.id).slice().reverse(),
    [s.boardMessages, board?.id],
  );

  const sendMessage = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!board || !draft.trim()) return;
    s.addBoardMessage(board.id, draft.trim());
    setDraft("");
  };

  return (
    <div className="h-screen overflow-hidden bg-[#d1d7db] text-[#111b21]">
      <div className="mx-auto flex h-full max-w-[1600px] bg-white shadow-2xl">
        <aside className="hidden h-full w-full flex-col border-r border-[#d1d7db] bg-white md:flex md:w-[390px] md:min-w-[360px]">
          <header className="flex h-[60px] items-center justify-between bg-[#f0f2f5] px-4">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-full bg-[#00a884] text-sm font-black text-white">
                {initialsFor(s.activeUser?.name || "Me")}
              </div>
              <span className="text-sm font-bold">WhatsApp</span>
            </div>
            <div className="flex items-center gap-5 text-[#54656f]">
              <Camera size={20} />
              <MoreVertical size={21} />
            </div>
          </header>

          <div className="bg-white px-3 py-2">
            <div className="flex h-9 items-center gap-3 rounded-lg bg-[#f0f2f5] px-4 text-[#667781]">
              <Search size={17} />
              <span className="text-sm">Search or start new chat</span>
            </div>
          </div>

          <div className="safe-scroll flex-1 overflow-y-auto">
            {s.boards.map((b) => {
              const p = s.parties.find((x) => x.id === b.external_party_id);
              const last = s.boardMessages.find((m) => m.board_id === b.id);
              const count = s.boardMessages.filter((m) => m.board_id === b.id).length;
              return (
                <button
                  key={b.id}
                  onClick={() => setBoardId(b.id)}
                  className={`grid w-full grid-cols-[52px_1fr] gap-3 px-3 py-3 text-left transition ${b.id === board?.id ? "bg-[#f0f2f5]" : "bg-white hover:bg-[#f5f6f6]"}`}
                >
                  <div className="flex h-12 w-12 items-center justify-center rounded-full bg-[#dfe5e7] text-sm font-black text-[#54656f]">
                    {initialsFor(b.board_name)}
                  </div>
                  <div className="min-w-0 border-b border-[#e9edef] pb-3">
                    <div className="flex items-center justify-between gap-3">
                      <p className="truncate text-[17px] font-semibold">{b.board_name}</p>
                      <span className="shrink-0 text-xs text-[#667781]">{chatTime(last?.created_at)}</span>
                    </div>
                    <div className="mt-1 flex items-center justify-between gap-3">
                      <p className="truncate text-sm text-[#667781]">
                        {last?.text || `${formatHumanLabel(p?.party_type || "internal")} chat`}
                      </p>
                      {count > 0 && <span className="grid h-5 min-w-5 place-items-center rounded-full bg-[#25d366] px-1.5 text-xs font-bold text-white">{count}</span>}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        </aside>

        <main className="hidden h-full flex-1 flex-col bg-[#efeae2] md:flex">
          <header className="flex h-[60px] items-center justify-between bg-[#f0f2f5] px-4">
            <div className="flex min-w-0 items-center gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#dfe5e7] text-sm font-black text-[#54656f]">
                {initialsFor(board?.board_name || "Chat")}
              </div>
              <div className="min-w-0">
                <h1 className="truncate text-base font-semibold">{board?.board_name || "Select a chat"}</h1>
                <p className="truncate text-xs text-[#667781]">{party?.phone || "Internal"}{party?.location ? `, ${party.location}` : ""}</p>
              </div>
            </div>
            <div className="flex items-center gap-6 text-[#54656f]">
              <Video size={21} />
              <Phone size={20} />
              <Search size={20} />
              <MoreVertical size={21} />
            </div>
          </header>

          <div className="safe-scroll flex-1 overflow-y-auto bg-[radial-gradient(circle_at_center,rgba(0,0,0,0.03)_1px,transparent_1px)] bg-[length:18px_18px] px-10 py-6">
            <div className="mx-auto flex max-w-4xl flex-col gap-2">
              <div className="mx-auto mb-3 rounded-lg bg-[#ffeecd] px-4 py-2 text-center text-xs font-semibold text-[#54656f] shadow-sm">
                Today
              </div>
              {messages.map((m, index) => {
                const outgoing = index % 2 === 0;
                return (
                  <div key={m.id} className={`flex ${outgoing ? "justify-end" : "justify-start"}`}>
                    <div className={`max-w-[68%] rounded-lg px-3 py-2 shadow-sm ${outgoing ? "bg-[#d9fdd3]" : "bg-white"}`}>
                      <p className="whitespace-pre-wrap text-[15px] leading-5">{m.text || formatHumanLabel(m.message_type)}</p>
                      <div className="mt-1 flex items-center justify-end gap-1 text-[11px] text-[#667781]">
                        <span>{chatTime(m.created_at)}</span>
                        {outgoing && <CheckCheck size={15} className="text-[#53bdeb]" />}
                      </div>
                    </div>
                  </div>
                );
              })}
              {messages.length === 0 && (
                <div className="mx-auto rounded-lg bg-white px-4 py-2 text-sm font-semibold text-[#667781] shadow-sm">
                  No messages yet
                </div>
              )}
            </div>
          </div>

          <form onSubmit={sendMessage} className="flex min-h-[62px] items-center gap-3 bg-[#f0f2f5] px-4 py-2">
            <button type="button" className="grid h-10 w-10 place-items-center text-[#54656f]" aria-label="Emoji">
              <Smile size={24} />
            </button>
            <button type="button" className="grid h-10 w-10 place-items-center text-[#54656f]" aria-label="Attach">
              <Paperclip size={23} />
            </button>
            <input
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              className="h-11 flex-1 rounded-lg bg-white px-4 text-[15px] outline-none"
              placeholder="Type a message"
            />
            <button type="submit" className="grid h-10 w-10 place-items-center rounded-full bg-[#00a884] text-white" aria-label="Send message">
              <Send size={19} />
            </button>
          </form>
        </main>

        <main className="flex h-full flex-1 flex-col bg-[#efeae2] md:hidden">
          <header className="flex h-[60px] items-center gap-3 bg-[#008069] px-4 text-white">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-white/20 text-sm font-black">
              {initialsFor(board?.board_name || "Chat")}
            </div>
            <div className="min-w-0 flex-1">
              <h1 className="truncate text-base font-semibold">{board?.board_name || "Chat"}</h1>
              <p className="truncate text-xs text-white/75">{party?.phone || "Internal"}</p>
            </div>
            <Phone size={19} />
            <MoreVertical size={20} />
          </header>
          <div className="safe-scroll flex-1 overflow-y-auto px-4 py-5">
            <div className="flex flex-col gap-2">
              {messages.map((m, index) => {
                const outgoing = index % 2 === 0;
                return (
                  <div key={m.id} className={`flex ${outgoing ? "justify-end" : "justify-start"}`}>
                    <div className={`max-w-[82%] rounded-lg px-3 py-2 shadow-sm ${outgoing ? "bg-[#d9fdd3]" : "bg-white"}`}>
                      <p className="text-[15px] leading-5">{m.text || formatHumanLabel(m.message_type)}</p>
                      <p className="mt-1 text-right text-[11px] text-[#667781]">{chatTime(m.created_at)}</p>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
          <form onSubmit={sendMessage} className="flex items-center gap-2 p-2">
            <input
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              className="h-11 flex-1 rounded-full bg-white px-4 text-[15px] outline-none"
              placeholder="Type a message"
            />
            <button type="submit" className="grid h-11 w-11 place-items-center rounded-full bg-[#00a884] text-white" aria-label="Send message">
              <Send size={18} />
            </button>
          </form>
        </main>
      </div>
    </div>
  );
}
