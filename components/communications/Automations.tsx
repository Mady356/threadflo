"use client";

import Link from "next/link";
import { useState } from "react";
import { Alert, Badge, Screen } from "@/components/threadflo/ui";
import { ConnectionBadge, DELIVERY, ErrorNote, post, timeAgo, useJson, type ConnectionView } from "./shared";
import "./communications.css";

type Rule = {
  key: string; name: string; trigger: string; scope: string; needsTemplate: boolean; description: string;
  enabled: boolean; templateName: string | null; templateLanguage: string; templateStatus: string | null;
  templateOptions: { name: string; language: string }[]; suggestion: { name: string; body: string; parameters: number } | null;
  canEnable: boolean; blockers: string[]; lastError: string | null; lastErrorAt: string | null;
  counts: Record<string, number>; recent: { status: string; reason: string | null; at: string; reference: string | null; error: string | null }[];
};
type Data = { connection: ConnectionView; rules: Rule[]; canManage: boolean; templatesLocal: boolean };

const OUTBOX_LABEL: Record<string, string> = { ready: "Waiting", submitting: "Sending", submitted: "Sent", failed: "Failed", uncertain: "Uncertain", suppressed: "Not sent", cancelled: "Cancelled" };

export function CommsAutomations() {
  const { data, error, reload } = useJson<Data>("/api/communications/automations");
  const [err, setErr] = useState<string | null>(null);
  const update = async (rule: Rule, patch: Record<string, unknown>) => {
    setErr(null);
    try {
      await post("/api/communications/automations", { ruleKey: rule.key, ...patch }, "PATCH");
    } catch (e) {
      setErr((e as Error).message);
    }
    await reload();
  };
  return (
    <Screen title="Automations" back="/more/communications" detail>
      <div className="cm-context"><span className="tf-cap">Production</span><ConnectionBadge connection={data?.connection} /></div>
      {data && data.connection.state === "not_configured" ? <Alert title="Connect WhatsApp to use automations" tone="watch"><Link className="cm-inline-link" href="/more/communications/settings">Set up WhatsApp</Link></Alert> : null}
      <span className="tf-sub">A message from a worker always reaches the inbox and the job, whatever is turned on here. Turning a rule off never changes Production.</span>
      <ErrorNote error={err || error} onRetry={() => void reload()} />
      {data?.rules.map((r) => (
        <section key={r.key} className="tf-card cm-rule">
          <div className="cm-rule-head">
            <span className="tf-grow">
              <span className="tf-name" style={{ display: "block" }}>{r.name}</span>
              <span className="tf-meta" style={{ display: "block" }}>When: {r.trigger}</span>
            </span>
            <button
              type="button" role="switch" className="tf-toggle" aria-checked={r.enabled} aria-label={`${r.name} ${r.enabled ? "on" : "off"}`}
              disabled={!data.canManage || (!r.enabled && !r.canEnable)}
              onClick={() => void update(r, { enabled: !r.enabled })}
            />
          </div>
          <span className="tf-sub">{r.description}</span>
          <span className="tf-cap">Who: {r.scope}</span>
          {r.needsTemplate ? (
            <label className="tf-field">
              <span>WhatsApp template{data.templatesLocal ? " (local test)" : ""}</span>
              <select aria-label={`${r.name} template`} value={r.templateName ? `${r.templateName}|${r.templateLanguage}` : ""} disabled={!data.canManage} onChange={(e) => {
                const [name, language] = e.target.value.split("|");
                void update(r, { templateName: name || null, templateLanguage: language || "en", ...(name ? {} : { enabled: false }) });
              }}>
                <option value="">None</option>
                {r.templateOptions.map((t) => <option key={`${t.name}|${t.language}`} value={`${t.name}|${t.language}`}>{t.name} · {t.language}</option>)}
              </select>
            </label>
          ) : <span className="tf-cap">Sent as a normal reply inside WhatsApp&apos;s 24-hour window; no template needed.</span>}
          {r.needsTemplate ? <span className="tf-cap">Needed outside the 24-hour window. Inside it, the same details go as a normal message.{r.templateStatus && r.templateStatus !== "APPROVED" ? ` Template status: ${r.templateStatus}.` : ""}</span> : null}
          {!r.enabled && r.blockers.length ? <span className="cm-blockers">{r.blockers.join(" ")}</span> : null}
          {r.lastError ? <Alert title="Last error" tone="urgent">{r.lastError} · {timeAgo(r.lastErrorAt)}</Alert> : null}
          {r.suggestion && !r.templateOptions.length ? (
            <details className="tf-disclosure">
              <summary>Template to submit to Meta<small>Not submitted by Threadflo</small></summary>
              <div className="tf-disclosure-body"><span className="tf-cap">Name <b>{r.suggestion.name}</b> · Utility · English · {r.suggestion.parameters} variables</span><pre className="cm-pre">{r.suggestion.body}</pre></div>
            </details>
          ) : null}
          <div className="cm-history">
            <span className="tf-eyebrow">Last 30 days</span>
            <span className="cm-badges">
              {Object.entries(r.counts).length ? Object.entries(r.counts).map(([k, n]) => <Badge key={k} tone={k === "failed" ? "urgent" : k === "uncertain" || k === "suppressed" ? "watch" : "neutral"}>{OUTBOX_LABEL[k] || k} {n}</Badge>) : <span className="tf-cap">Nothing yet</span>}
            </span>
            {r.recent.slice(0, 4).map((h, i) => (
              <span key={i} className="tf-cap">{timeAgo(h.at)} · {h.reference || "—"} · {OUTBOX_LABEL[h.status] || DELIVERY[h.status]?.label || h.status}{h.reason ? ` — ${h.reason}` : ""}{h.error ? ` — ${h.error}` : ""}</span>
            ))}
          </div>
        </section>
      ))}
      <span className="tf-cap">Purchase and Sales automations will appear here once those modules are connected.</span>
    </Screen>
  );
}
