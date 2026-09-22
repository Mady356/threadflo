"use client";

import { useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import Link from "next/link";
import {
  answerOwnerQuestion,
  loadOwnerAskHistory,
  saveOwnerAskHistory,
  type OwnerAskMessage,
} from "@/lib/owner/ask";
import { recordOwnerDecision } from "@/lib/owner/decisions";
import { useOwnerAnalyticsInput } from "@/lib/owner/use-owner-analytics";
import { useOSStore } from "@/lib/os-store";

export function OwnerAskPage() {
  const search = useSearchParams();
  const input = useOwnerAnalyticsInput();
  const { businessGroup } = useOSStore();
  const insightId = search.get("insight") || undefined;
  const initialQ = search.get("q") || "";
  const [draft, setDraft] = useState(initialQ);
  const [messages, setMessages] = useState<OwnerAskMessage[]>([]);

  useEffect(() => {
    const history = loadOwnerAskHistory();
    setMessages(history);
    if (initialQ) {
      const ownerMsg: OwnerAskMessage = {
        id: `owner-${Date.now()}`,
        role: "owner",
        text: initialQ,
        createdAt: new Date().toISOString(),
      };
      const reply = answerOwnerQuestion(input, initialQ, { insightId });
      const next = [...history, ownerMsg, reply].slice(-40);
      setMessages(next);
      saveOwnerAskHistory(next);
    }
    // intentionally once on mount for deep-link question
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const send = (text: string) => {
    const trimmed = text.trim();
    if (!trimmed) return;
    const ownerMsg: OwnerAskMessage = {
      id: `owner-${Date.now()}`,
      role: "owner",
      text: trimmed,
      createdAt: new Date().toISOString(),
    };
    const reply = answerOwnerQuestion(input, trimmed, { insightId });
    const next = [...messages, ownerMsg, reply].slice(-40);
    setMessages(next);
    saveOwnerAskHistory(next);
    setDraft("");

    if (/save this as business context/i.test(trimmed)) {
      recordOwnerDecision({
        businessId: businessGroup.id,
        insightId: insightId || null,
        recommendationType: "business_context_note",
        ownerResponse: "modified",
        ownerReason: messages.filter((m) => m.role === "owner").at(-1)?.text || trimmed,
        finalAction: "Saved owner business context",
      });
    }
  };

  return (
    <div className="mx-auto grid max-w-3xl gap-6">
      <header className="grid gap-1">
        <Link href="/owner" className="text-sm font-semibold text-sageDark">← Overview</Link>
        <h1 className="font-display text-3xl text-ink">Ask Satvaseekr</h1>
        <p className="text-sm text-muted">Grounded in your calculated business data — not invented forecasts.</p>
      </header>

      <div className="grid gap-3">
        {messages.length === 0 ? (
          <div className="rounded-2xl bg-white/70 px-4 py-6 text-sm text-muted ring-1 ring-border/50">
            Ask about inventory ageing, sales movement, overdue jobs, or capital tied in stock.
          </div>
        ) : null}
        {messages.map((message) => (
          <div
            key={message.id}
            className={`rounded-2xl px-4 py-3 text-sm leading-relaxed ${
              message.role === "owner"
                ? "ml-8 bg-sageSoft text-sageDark"
                : "mr-4 whitespace-pre-wrap bg-white text-ink ring-1 ring-border/50"
            }`}
          >
            <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-muted">
              {message.role === "owner" ? "You" : "Satvaseekr"}
            </p>
            {message.text}
            {message.followUps?.length ? (
              <div className="mt-3 flex flex-wrap gap-2">
                {message.followUps.map((follow) => (
                  <button
                    key={follow}
                    type="button"
                    onClick={() => send(follow)}
                    className="rounded-full bg-[#f7f3ea] px-3 py-1 text-xs font-semibold text-ink"
                  >
                    {follow}
                  </button>
                ))}
              </div>
            ) : null}
          </div>
        ))}
      </div>

      <form
        className="sticky bottom-24 grid gap-2 md:bottom-4"
        onSubmit={(e) => {
          e.preventDefault();
          send(draft);
        }}
      >
        <textarea
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          rows={3}
          placeholder="Ask a question about your business..."
          className="w-full rounded-2xl bg-white px-4 py-3 text-sm text-ink ring-1 ring-border/70 outline-none focus:ring-sage/40"
        />
        <button type="submit" className="inline-flex min-h-11 items-center justify-center rounded-xl bg-sage px-4 text-sm font-semibold text-white">
          Ask
        </button>
      </form>
    </div>
  );
}
