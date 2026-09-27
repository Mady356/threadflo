"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { MessageSquareText, X } from "lucide-react";
import { answerOwnerQuestion } from "@/lib/owner/ask";
import { askThreadfloServer, entityRefs } from "@/lib/intelligence/ask-client";
import {
  appendMessage,
  createConversation,
  type AiMessage,
} from "@/lib/owner/chat-store";
import { useOwnerAnalyticsInput } from "@/lib/owner/use-owner-analytics";
import { useOSStore } from "@/lib/os-store";
import { useOwnerPanel } from "@/lib/owner/panel-context";

function domainFromPath(pathname: string) {
  if (pathname.startsWith("/owner/inventory")) return "inventory";
  if (pathname.startsWith("/owner/sales")) return "sales";
  if (pathname.startsWith("/owner/production")) return "production";
  if (pathname.startsWith("/owner/customers")) return "customers";
  if (pathname.startsWith("/owner/suppliers")) return "suppliers";
  if (pathname.startsWith("/owner/ask")) return "ask";
  if (pathname.startsWith("/owner")) return "overview";
  return undefined;
}

export function ContextualAssistant() {
  const pathname = usePathname();
  const search = useSearchParams();
  const input = useOwnerAnalyticsInput();
  const { businessGroup, activeUser } = useOSStore();
  const { panel, openProduct, openCustomer, openSupplier, openWorker, openJob } = useOwnerPanel();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState("");
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [messages, setMessages] = useState<AiMessage[]>([]);

  const pageContext = useMemo(() => ({
    route: pathname,
    domain: domainFromPath(pathname),
    filters: {
      days: search.get("days"),
      category: search.get("category"),
      supplier: search.get("supplier"),
      location: search.get("location"),
      from: search.get("from"),
      to: search.get("to"),
      report: pathname.startsWith("/owner/reports/") ? pathname.split("/").at(-1) : null,
    },
    productId: panel.kind === "product" ? panel.id || undefined : search.get("product") || undefined,
    customerId: panel.kind === "customer" ? panel.id || undefined : undefined,
    selected_entity_ids: panel.id ? [panel.id] : [],
  }), [pathname, search, panel]);

  const contextLabel = useMemo(() => {
    const parts = [
      pageContext.domain,
      pageContext.filters.days ? `${pageContext.filters.days}+ days` : null,
      panel.kind ? `${panel.kind} selected` : null,
      pageContext.filters.report?.replaceAll("_", " "),
      pageContext.filters.from && pageContext.filters.to ? `${pageContext.filters.from} – ${pageContext.filters.to}` : null,
    ].filter(Boolean);
    return parts.join(" · ");
  }, [pageContext, panel.kind]);

  useEffect(() => {
    if (!open || conversationId) return;
    const conv = createConversation({
      businessId: businessGroup.id,
      userId: activeUser.id,
      title: `Ask · ${pageContext.domain || "Owner"}`,
    });
    setConversationId(conv.id);
    setMessages([]);
  }, [open, conversationId, businessGroup.id, activeUser.id, pageContext.domain]);

  // Hide on full Ask page — that workspace has its own composer
  if (pathname.startsWith("/owner/ask")) return null;

  const send = (text: string) => {
    const trimmed = text.trim();
    if (!trimmed || !conversationId) return;
    const ownerMsg = appendMessage({
      conversation_id: conversationId,
      role: "owner",
      content: trimmed,
      context_snapshot: pageContext,
    });
    const reply = answerOwnerQuestion(input, trimmed, { pageContext });
    void askThreadfloServer({ question: trimmed, productId: pageContext.productId, conversationId, businessId: businessGroup.id }).then((server) => {
      const text = server && (server.usedKnowledge || server.usedLedger) ? server.text : reply.text;
      const references = server && (server.usedKnowledge || server.usedLedger) ? server.references : reply.references;
      const satvaMsg = appendMessage({
        conversation_id: conversationId,
        role: "satvaseekr",
        content: text,
        context_snapshot: pageContext,
        references: entityRefs(references) || reply.references,
        suggested_actions: reply.suggested_actions,
      });
      setMessages((current) => [...current, ownerMsg, satvaMsg]);
    });
    setDraft("");
  };

  const openRef = (type: string, id: string) => {
    if (type === "product") openProduct(id);
    else if (type === "customer") openCustomer(id);
    else if (type === "supplier") openSupplier(id);
    else if (type === "worker") openWorker(id);
    else if (type === "job") openJob(id);
  };

  return (
    <>
      <button
        type="button"
        aria-label="Ask threadflo"
        onClick={() => setOpen(true)}
        className="fixed bottom-24 right-5 z-[75] grid h-12 w-12 place-items-center rounded-full bg-sage text-white shadow-[0_8px_24px_rgba(63,111,90,0.28)] transition hover:scale-[1.03] focus:outline-none focus-visible:ring-2 focus-visible:ring-sage/50 md:bottom-8 md:right-8"
      >
        <MessageSquareText size={20} />
      </button>

      {open ? (
        <div className="fixed bottom-40 right-4 z-[76] flex h-[min(480px,60vh)] w-[min(380px,calc(100vw-2rem))] flex-col overflow-hidden rounded-2xl border border-[#e8dfd0] bg-[#fbf8f1] shadow-[0_16px_40px_rgba(33,30,25,0.12)] md:bottom-24 md:right-8">
          <div className="flex items-start justify-between gap-2 border-b border-[#e8dfd0]/80 px-4 py-3">
            <div>
              <p className="font-display text-lg text-ink">Ask threadflo</p>
              {contextLabel ? <p className="mt-0.5 text-[11px] font-medium text-muted">Context: {contextLabel}</p> : null}
            </div>
            <div className="flex items-center gap-1">
              <Link
                href={`/owner/ask?conversation=${conversationId || ""}`}
                className="px-2 text-xs font-semibold text-sageDark"
              >
                Expand
              </Link>
              <button type="button" aria-label="Close assistant" onClick={() => setOpen(false)} className="grid h-9 w-9 place-items-center rounded-lg hover:bg-white">
                <X size={16} />
              </button>
            </div>
          </div>

          <div className="flex-1 space-y-3 overflow-y-auto px-4 py-3">
            {!messages.length ? (
              <p className="text-sm text-muted">Ask about what you are looking at.</p>
            ) : null}
            {messages.map((message) => (
              <div
                key={message.id}
                className={`rounded-xl px-3 py-2 text-sm leading-relaxed ${
                  message.role === "owner" ? "ml-6 bg-sageSoft text-sageDark" : "mr-2 whitespace-pre-wrap bg-white text-ink ring-1 ring-[#e8dfd0]"
                }`}
              >
                {message.content}
                {message.references?.length ? (
                  <div className="mt-2 flex flex-wrap gap-2">
                    {message.references.map((ref) => (
                      <button
                        key={`${ref.type}-${ref.id}`}
                        type="button"
                        onClick={() => openRef(ref.type, ref.id)}
                        className="text-xs font-semibold text-sageDark underline-offset-2 hover:underline"
                      >
                        {ref.label}
                      </button>
                    ))}
                  </div>
                ) : null}
                {message.suggested_actions?.length ? (
                  <div className="mt-2 flex flex-wrap gap-2">
                    {message.suggested_actions.filter((a) => a.supported).map((action) => (
                      <Link key={action.id} href={action.href} className="rounded-full bg-[#f7f3ea] px-2.5 py-1 text-xs font-semibold text-ink">
                        {action.label}
                      </Link>
                    ))}
                  </div>
                ) : null}
              </div>
            ))}
          </div>

          <form
            className="border-t border-[#e8dfd0]/80 p-3"
            onSubmit={(e) => {
              e.preventDefault();
              send(draft);
            }}
          >
            <div className="flex gap-2">
              <input
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                placeholder="Ask a question…"
                className="h-11 flex-1 rounded-xl bg-white px-3 text-sm outline-none ring-1 ring-[#e8dfd0] focus:ring-sage/40"
              />
              <button type="submit" className="inline-flex h-11 items-center rounded-xl bg-sage px-3 text-sm font-semibold text-white">
                Ask
              </button>
            </div>
          </form>
        </div>
      ) : null}
    </>
  );
}
