"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { FolderPlus, MessageSquarePlus, Search } from "lucide-react";
import { answerOwnerQuestion } from "@/lib/owner/ask";
import { askThreadfloServer, entityRefs } from "@/lib/intelligence/ask-client";
import {
  appendMessage,
  archiveConversation,
  createConversation,
  createProject,
  listConversations,
  listMessages,
  listProjects,
  moveConversationToProject,
  type AiConversation,
  type AiMessage,
  type AiProject,
} from "@/lib/owner/chat-store";
import { useOwnerAnalyticsInput } from "@/lib/owner/use-owner-analytics";
import { useOSStore } from "@/lib/os-store";
import { useOwnerPanel } from "@/lib/owner/panel-context";
import { useWorkerFormMode } from "@/lib/worker-form-mode";

export function OwnerAskPage() {
  const router = useRouter();
  const search = useSearchParams();
  const input = useOwnerAnalyticsInput();
  const { businessGroup, activeUser } = useOSStore();
  const { openProduct, openCustomer, openSupplier, openWorker, openJob } = useOwnerPanel();
  const { isPhoneMode, hydrated } = useWorkerFormMode();
  const phone = hydrated && isPhoneMode;

  const [projects, setProjects] = useState<AiProject[]>([]);
  const [conversations, setConversations] = useState<AiConversation[]>([]);
  const [activeId, setActiveId] = useState<string | null>(search.get("conversation"));
  const [messages, setMessages] = useState<AiMessage[]>([]);
  const [draft, setDraft] = useState(search.get("q") || "");
  const [query, setQuery] = useState("");
  const [projectFilter, setProjectFilter] = useState<string | null>(search.get("project"));
  const [sidebarOpen, setSidebarOpen] = useState(!phone);

  const refresh = () => {
    setProjects(listProjects(businessGroup.id, activeUser.id));
    setConversations(listConversations(businessGroup.id, activeUser.id, { q: query || undefined }));
  };

  useEffect(() => {
    refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [businessGroup.id, activeUser.id, query]);

  useEffect(() => {
    if (!activeId) {
      const conv = createConversation({
        businessId: businessGroup.id,
        userId: activeUser.id,
        projectId: projectFilter,
      });
      setActiveId(conv.id);
      refresh();
      return;
    }
    setMessages(listMessages(activeId));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeId]);

  useEffect(() => {
    const initial = search.get("q");
    if (initial && activeId && messages.length === 0) {
      send(initial, activeId);
      setDraft("");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeId]);

  const visibleConversations = useMemo(() => {
    if (!projectFilter) return conversations;
    return conversations.filter((c) => c.project_id === projectFilter);
  }, [conversations, projectFilter]);

  const send = (text: string, conversationId = activeId) => {
    const trimmed = text.trim();
    if (!trimmed || !conversationId) return;
    const pageContext = {
      route: "/owner/ask",
      domain: "ask",
      productId: search.get("product") || undefined,
      customerId: search.get("customer") || undefined,
    };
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
      refresh();
    });
  };

  const newChat = () => {
    const conv = createConversation({
      businessId: businessGroup.id,
      userId: activeUser.id,
      projectId: projectFilter,
    });
    setActiveId(conv.id);
    setMessages([]);
    refresh();
    router.replace(`/owner/ask?conversation=${conv.id}${projectFilter ? `&project=${projectFilter}` : ""}`);
  };

  const newProject = () => {
    const name = window.prompt("Project name");
    if (!name?.trim()) return;
    const project = createProject({
      businessId: businessGroup.id,
      userId: activeUser.id,
      name: name.trim(),
    });
    setProjectFilter(project.id);
    refresh();
  };

  const openRef = (type: string, id: string) => {
    if (type === "product") openProduct(id);
    else if (type === "customer") openCustomer(id);
    else if (type === "supplier") openSupplier(id);
    else if (type === "worker") openWorker(id);
    else if (type === "job") openJob(id);
  };

  return (
    <div className={`grid min-h-[70vh] overflow-hidden rounded-2xl border border-[#e8dfd0] bg-[#fbf8f1] ${phone ? "" : "md:grid-cols-[260px_1fr]"}`}>
      {(sidebarOpen || !phone) && (
        <aside className="border-b border-[#e8dfd0] md:border-b-0 md:border-r">
          <div className="grid gap-2 p-3">
            <button
              type="button"
              onClick={newChat}
              className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-sage px-3 text-sm font-semibold text-white"
            >
              <MessageSquarePlus size={16} /> New chat
            </button>
            <button
              type="button"
              onClick={newProject}
              className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-white px-3 text-sm font-semibold text-ink ring-1 ring-[#e8dfd0]"
            >
              <FolderPlus size={16} /> New project
            </button>
            <label className="relative">
              <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search chats"
                className="h-10 w-full rounded-xl bg-white pl-8 pr-3 text-sm outline-none ring-1 ring-[#e8dfd0]"
              />
            </label>
          </div>

          <div className="px-3 pb-2">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-muted">Projects</p>
            <button
              type="button"
              onClick={() => setProjectFilter(null)}
              className={`mt-1 w-full rounded-lg px-2 py-2 text-left text-sm ${!projectFilter ? "bg-sageSoft text-sageDark" : "text-ink hover:bg-white"}`}
            >
              All chats
            </button>
            {projects.map((project) => (
              <button
                key={project.id}
                type="button"
                onClick={() => setProjectFilter(project.id)}
                className={`w-full rounded-lg px-2 py-2 text-left text-sm ${projectFilter === project.id ? "bg-sageSoft text-sageDark" : "text-ink hover:bg-white"}`}
              >
                {project.name}
              </button>
            ))}
          </div>

          <div className="max-h-[50vh] overflow-y-auto px-3 pb-4">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-muted">Recent</p>
            {visibleConversations.map((conv) => (
              <div key={conv.id} className="group flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => {
                    setActiveId(conv.id);
                    router.replace(`/owner/ask?conversation=${conv.id}`);
                    if (phone) setSidebarOpen(false);
                  }}
                  className={`min-w-0 flex-1 rounded-lg px-2 py-2 text-left text-sm ${
                    activeId === conv.id ? "bg-white text-ink ring-1 ring-[#e8dfd0]" : "text-muted hover:bg-white/70"
                  }`}
                >
                  <span className="line-clamp-2">{conv.title}</span>
                </button>
                <button
                  type="button"
                  aria-label="Archive chat"
                  className="hidden h-8 w-8 place-items-center rounded-lg text-xs text-muted group-hover:grid hover:bg-white"
                  onClick={() => {
                    archiveConversation(conv.id);
                    if (activeId === conv.id) setActiveId(null);
                    refresh();
                  }}
                >
                  ×
                </button>
              </div>
            ))}
            {!visibleConversations.length ? (
              <p className="px-2 py-3 text-xs text-muted">No chats yet.</p>
            ) : null}
          </div>
        </aside>
      )}

      <section className="flex min-h-[70vh] flex-col">
        <header className="flex items-center justify-between gap-3 border-b border-[#e8dfd0]/80 px-4 py-3">
          <div>
            {phone ? (
              <button type="button" className="text-sm font-semibold text-sageDark" onClick={() => setSidebarOpen((v) => !v)}>
                {sidebarOpen ? "Hide chats" : "Chats"}
              </button>
            ) : (
              <h1 className="font-display text-3xl text-ink">Ask threadflo</h1>
            )}
            <p className="text-xs text-muted">Answers use calculated records from this business</p>
          </div>
          {activeId && projects.length ? (
            <select
              className="h-9 rounded-lg bg-white px-2 text-xs ring-1 ring-[#e8dfd0]"
              value={conversations.find((c) => c.id === activeId)?.project_id || ""}
              onChange={(e) => {
                moveConversationToProject(activeId, e.target.value || null);
                refresh();
              }}
            >
              <option value="">No project</option>
              {projects.map((p) => (
                <option key={p.id} value={p.id}>{p.name}</option>
              ))}
            </select>
          ) : null}
        </header>

        <div className="flex-1 space-y-4 overflow-y-auto px-4 py-5 md:px-8">
          {!messages.length ? (
            <div className="mx-auto max-w-xl py-10 text-center">
              <p className="font-display text-2xl text-ink">New chat</p>
              <div className="mt-6 flex flex-wrap justify-center gap-2">
                {["Why is inventory ageing?", "Which jobs are overdue?", "What should I reorder?"].map((q) => (
                  <button
                    key={q}
                    type="button"
                    onClick={() => send(q)}
                    className="rounded-full bg-white px-3 py-2 text-xs font-semibold text-ink ring-1 ring-[#e8dfd0]"
                  >
                    {q}
                  </button>
                ))}
              </div>
            </div>
          ) : null}

          {messages.map((message) => (
            <div
              key={message.id}
              className={`mx-auto max-w-3xl rounded-2xl px-4 py-3 text-sm leading-relaxed ${
                message.role === "owner"
                  ? "ml-auto bg-sageSoft text-sageDark"
                  : "mr-auto whitespace-pre-wrap bg-white text-ink ring-1 ring-[#e8dfd0]"
              }`}
            >
              {message.content}
              {message.references?.length ? (
                <div className="mt-3 flex flex-wrap gap-2">
                  {message.references.map((ref) => (
                    <button
                      key={`${ref.type}-${ref.id}`}
                      type="button"
                      onClick={() => openRef(ref.type, ref.id)}
                      className="text-xs font-semibold text-sageDark underline-offset-2 hover:underline"
                    >
                      Open {ref.label}
                    </button>
                  ))}
                </div>
              ) : null}
              {message.suggested_actions?.filter((a) => a.supported).map((action) => (
                <Link key={action.id} href={action.href} className="mt-2 mr-2 inline-flex text-xs font-semibold text-sageDark">
                  {action.label} →
                </Link>
              ))}
            </div>
          ))}
        </div>

        <form
          className="border-t border-[#e8dfd0]/80 p-4"
          onSubmit={(e) => {
            e.preventDefault();
            send(draft);
            setDraft("");
          }}
        >
          <div className="mx-auto flex max-w-3xl gap-2">
            <textarea
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              rows={2}
              placeholder="Message threadflo…"
              className="min-h-12 flex-1 resize-none rounded-2xl bg-white px-4 py-3 text-sm outline-none ring-1 ring-[#e8dfd0] focus:ring-sage/40"
            />
            <button type="submit" className="inline-flex h-12 items-center self-end rounded-xl bg-sage px-4 text-sm font-semibold text-white">
              Send
            </button>
          </div>
          <p className="mx-auto mt-2 max-w-3xl text-[11px] text-muted">
            threadflo can make mistakes. Check important information against your records.
          </p>
        </form>
      </section>
    </div>
  );
}
