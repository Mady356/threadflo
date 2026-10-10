"use client";

import { useEffect, useState } from "react";
import { Alert, Badge, Button, Screen } from "@/components/threadflo/ui";
import { clock, ConnectionBadge, ErrorNote, post, useJson, type ConnectionView } from "./shared";
import "./communications.css";

type Data = {
  connection: ConnectionView & { lastCheckedAt: string | null; verifiedName: string | null };
  cloud: { env: Record<string, boolean | string>; available: boolean; graphVersion: string };
  localAvailable: boolean;
  templates: { name: string; language: string; status: string; category: string | null; parameter_count: number }[];
  usage: { month: string; submitted: number; templates: number; byCategory: { category: string; count: number }[] };
  canManage: boolean;
};

const ENV_LABELS: [string, string][] = [
  ["phoneNumberId", "WHATSAPP_CLOUD_PHONE_NUMBER_ID"],
  ["accessToken", "WHATSAPP_CLOUD_ACCESS_TOKEN"],
  ["appSecret", "WHATSAPP_APP_SECRET"],
  ["verifyToken", "WHATSAPP_WEBHOOK_VERIFY_TOKEN"],
  ["wabaId", "WHATSAPP_CLOUD_WABA_ID (templates)"],
  ["businessGroupId", "WHATSAPP_CLOUD_BUSINESS_GROUP_ID"],
];

/** WhatsApp connection state. Never shows "connected" without a checked, active connection. */
export function CommsSettings() {
  const { data, error, reload } = useJson<Data>("/api/communications/connection");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [origin, setOrigin] = useState("");
  useEffect(() => setOrigin(window.location.origin), []);
  const act = async (action: string, confirm?: string) => {
    if (confirm && !window.confirm(confirm)) return;
    setBusy(true);
    setErr(null);
    try {
      await post("/api/communications/connection", { action });
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
      void reload();
    }
  };
  const c = data?.connection;
  const configured = c && c.state !== "not_configured";
  return (
    <Screen title="WhatsApp" back="/more/communications" detail>
      <ErrorNote error={err || error} onRetry={() => void reload()} />
      {c ? (
        <section className="tf-card tf-stack">
          <ConnectionBadge connection={c} />
          <span className="tf-name">{configured ? c.displayPhone || "Business number" : "No WhatsApp number connected"}</span>
          {c.verifiedName ? <span className="tf-meta">Display name: {c.verifiedName}</span> : null}
          {c.detail ? <span className="tf-sub">{c.detail}</span> : null}
          {c.lastCheckedAt ? <span className="tf-cap">Last checked {clock(c.lastCheckedAt)}</span> : null}
          {c.state === "local_test" ? <Alert title="Test mode" tone="watch">Messages are handled on this computer only and never reach WhatsApp. Use “reply as this contact” in a conversation to act as a worker.</Alert> : null}
          {c.state === "meta_test" ? <span className="tf-cap">Meta test number: messages only reach recipients added to the test number in Meta&apos;s developer dashboard.</span> : null}
          {data.canManage && configured ? (
            <div className="cm-inline-actions">
              <Button disabled={busy} onClick={() => void act("check")}>Check connection</Button>
              <Button disabled={busy} onClick={() => void act("sync_templates")}>Refresh templates</Button>
              <Button variant="danger" disabled={busy} onClick={() => void act("disable", "Disconnect WhatsApp? Automations stop; history is kept.")}>Disconnect</Button>
            </div>
          ) : null}
        </section>
      ) : null}

      {data && !configured ? (
        <section className="tf-stack">
          <div className="tf-eyebrow">Connect</div>
          <div className="tf-card tf-stack">
            <span className="tf-name">WhatsApp Cloud API number</span>
            <span className="tf-sub">For a Meta test number or an approved business number configured on the server. Connecting an existing WhatsApp Business app number or registering a new one from here comes in a later release.</span>
            <ul className="cm-env">
              {ENV_LABELS.map(([k, label]) => <li key={k}><Badge tone={data.cloud.env[k] ? "healthy" : "neutral"}>{data.cloud.env[k] ? "Set" : "Missing"}</Badge> <code>{label}</code></li>)}
            </ul>
            <span className="tf-cap">Graph API {data.cloud.graphVersion} · Webhook URL: <code>{origin}/api/communications/webhooks/whatsapp</code></span>
            {data.canManage ? <Button variant="primary" disabled={busy || !data.cloud.available} onClick={() => void act("register_cloud")}>Connect this number</Button> : null}
            {!data.cloud.available ? <span className="tf-cap">Available once every value above is set for this business on the server.</span> : null}
          </div>
          {data.localAvailable && data.canManage ? (
            <div className="tf-card tf-stack">
              <span className="tf-name">Local test provider</span>
              <span className="tf-sub">Development only. Try the whole flow without WhatsApp: nothing leaves this computer.</span>
              <Button disabled={busy} onClick={() => void act("use_local")}>Use local test provider</Button>
            </div>
          ) : null}
        </section>
      ) : null}

      {data && configured ? (
        <section className="tf-stack">
          <div className="tf-eyebrow">Templates{c?.state === "local_test" ? " · local test" : ""}</div>
          {data.templates.length ? (
            <div className="tf-list">
              {data.templates.map((t) => (
                <div key={`${t.name}${t.language}`} className="tf-row">
                  <span className="tf-grow"><span className="tf-name" style={{ display: "block" }}>{t.name}</span><span className="tf-meta" style={{ display: "block" }}>{t.language} · {t.category || "—"} · {t.parameter_count} variables</span></span>
                  <Badge tone={t.status === "APPROVED" ? "healthy" : t.status === "REJECTED" || t.status === "DISABLED" ? "urgent" : "watch"}>{t.status}</Badge>
                </div>
              ))}
            </div>
          ) : <span className="tf-sub">No templates found. Submit templates in WhatsApp Manager, then refresh.</span>}
          <div className="tf-eyebrow">This month ({data.usage.month})</div>
          <div className="tf-card tf-stack">
            <span className="tf-sub">{data.usage.submitted} messages sent · {data.usage.templates} templates</span>
            {data.usage.byCategory.length ? <span className="tf-cap">Billed categories reported by WhatsApp: {data.usage.byCategory.map((b) => `${b.category} ${b.count}`).join(" · ")}</span> : <span className="tf-cap">WhatsApp reports billing categories on delivery updates.</span>}
          </div>
        </section>
      ) : null}
    </Screen>
  );
}
