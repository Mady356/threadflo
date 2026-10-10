"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { Settings } from "lucide-react";
import { Alert, Empty, Screen, SearchInput } from "@/components/threadflo/ui";
import { ConnectionBadge, ErrorNote, post, timeAgo, useJson, type ConnectionView } from "./shared";
import "./communications.css";

type Status = { business: { name: string }; connection: ConnectionView; needsAction: number; permissions: { canAct: boolean; canManage: boolean } };
type Row = {
  id: string; title: string; contactType: string; module: string | null; reference: string | null; jobId: string | null;
  preview: string | null; direction: string | null; at: string | null; unread: number; needsAction: boolean; actionText: string | null; declarationJobId: string | null;
};

/** More → Communications. Filter and search live in the URL so Back from a job returns here unchanged. */
export function CommsInbox() {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const tab = params.get("tab") === "all" ? "all" : "needs";
  const [q, setQ] = useState(params.get("q") || "");
  const status = useJson<Status>("/api/communications/status");
  const inbox = useJson<{ rows: Row[] }>(`/api/communications/inbox?filter=${tab === "all" ? "all" : "needs"}&q=${encodeURIComponent(params.get("q") || "")}`);

  useEffect(() => {
    const t = setTimeout(() => {
      if ((params.get("q") || "") === q) return;
      const next = new URLSearchParams(params.toString());
      if (q) next.set("q", q); else next.delete("q");
      router.replace(`${pathname}?${next.toString()}`, { scroll: false });
    }, 250);
    return () => clearTimeout(t);
  }, [q, params, pathname, router]);

  const setTab = (t: "needs" | "all") => {
    const next = new URLSearchParams(params.toString());
    if (t === "all") next.set("tab", "all"); else next.delete("tab");
    router.replace(`${pathname}?${next.toString()}`, { scroll: false });
  };

  const markSeen = async (id: string) => {
    inbox.setData((d) => (d ? { rows: d.rows.map((r) => (r.id === id ? { ...r, unread: 0, needsAction: false, actionText: null } : r)) } : d));
    try {
      await post(`/api/communications/conversations/${id}/seen`);
    } finally {
      void inbox.reload();
      void status.reload();
    }
  };

  const s = status.data;
  const rows = inbox.data?.rows ?? [];
  const here = `${pathname}${params.toString() ? `?${params.toString()}` : ""}`;
  return (
    <Screen title="Communications" back="/more" action={<Link className="tf-home-action" href="/more/communications/settings" aria-label="WhatsApp settings"><Settings /></Link>}>
      <div className="cm-context">
        <span className="tf-cap">Business: <b>{s?.business.name ?? "…"}</b></span>
        <ConnectionBadge connection={s?.connection} />
      </div>
      {s && s.connection.state === "not_configured" ? (
        <Alert title="WhatsApp connection not configured" tone="watch">
          Production keeps working as usual. <Link className="cm-inline-link" href="/more/communications/settings">Set up WhatsApp</Link>
        </Alert>
      ) : null}
      {s && s.connection.state === "error" ? <Alert title="WhatsApp connection has a problem" tone="urgent">{s.connection.detail} <Link className="cm-inline-link" href="/more/communications/settings">Check connection</Link></Alert> : null}
      <div className="tf-chips" role="group" aria-label="Show">
        <button type="button" className="tf-chip" aria-pressed={tab === "needs"} onClick={() => setTab("needs")}>Needs action{s?.needsAction ? ` · ${s.needsAction}` : ""}</button>
        <button type="button" className="tf-chip" aria-pressed={tab === "all"} onClick={() => setTab("all")}>All messages</button>
      </div>
      <nav className="cm-sections" aria-label="Communications sections">
        <Link className="tf-link" href="/more/communications/contacts">Contacts</Link>
        <Link className="tf-link" href="/more/communications/automations">Automations</Link>
        <Link className="tf-link" href="/more/communications/settings">WhatsApp setup</Link>
      </nav>
      <SearchInput value={q} onChange={setQ} placeholder="Name, job no. or message" />
      <ErrorNote error={inbox.error} onRetry={() => void inbox.reload()} />
      {!inbox.data && inbox.loading ? <p className="tf-sub" role="status">Loading conversations…</p> : null}
      {inbox.data && !rows.length ? (
        <Empty title={q ? `Nothing matches “${q}”` : tab === "needs" ? "Nothing needs action" : "No messages yet"}>
          {q ? "Try a name or job number." : tab === "needs"
            ? "Ready-for-pickup replies and new messages from workers appear here."
            : "When a worker connected on WhatsApp replies, the conversation appears here."}
        </Empty>
      ) : null}
      {rows.length ? (
        <ul className="cm-inbox" aria-label="Conversations">
          {rows.map((r) => (
            <li key={r.id} className={`cm-inbox-row${r.unread ? " cm-unread" : ""}`}>
              <Link className="cm-inbox-open" href={`/more/communications/c/${r.id}?back=${encodeURIComponent(here)}`}>
                <span className="cm-inbox-head">
                  <span className="tf-name">{r.title}</span>
                  <span className="tf-cap cm-time">{timeAgo(r.at)}</span>
                </span>
                <span className="tf-meta">{[r.contactType, r.module, r.reference].filter(Boolean).join(" · ")}</span>
                {r.actionText ? <span className="cm-action-text">{r.actionText}</span> : null}
                {r.preview ? <span className="cm-preview">{r.direction === "outbound" ? "You: " : ""}“{r.preview}”</span> : null}
                {r.unread ? <span className="cm-dot" aria-label={`${r.unread} unread`} /> : null}
              </Link>
              {(r.jobId || (r.needsAction && s?.permissions.canAct)) ? (
                <span className="cm-row-actions">
                  {r.declarationJobId || r.jobId ? <Link className="tf-button" href={`/production?job=${r.declarationJobId || r.jobId}`}>Open job</Link> : null}
                  {r.needsAction && s?.permissions.canAct ? <button type="button" className="tf-button" onClick={() => void markSeen(r.id)}>Mark seen</button> : null}
                </span>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
    </Screen>
  );
}
