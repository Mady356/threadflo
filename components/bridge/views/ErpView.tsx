"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { AlertTriangle, BookOpenText, Plus, RefreshCw, Search, Settings2 } from "lucide-react";
import { threadfloAppOrigin } from "@/lib/bridge/host";
import { searchCatalog, type ErpCatalogEntry } from "@/lib/bridge/erp/catalog";
import type { BridgeContext, ErpConnectionView } from "@/lib/bridge/types";
import { AutoRefresh, Badge, DayTime, OptionCard, PageHeader, Section, TimeAgo, useAction } from "../ui";

export function ErpPicker({ onPick, exclude = [], includeNone = true, selected }: { onPick: (entry: ErpCatalogEntry) => void; exclude?: string[]; includeNone?: boolean; selected?: string | null }) {
  const [query, setQuery] = useState("");
  const list = useMemo(() => searchCatalog(query).filter((e) => !exclude.includes(e.id) && (includeNone || e.id !== "none")), [query, exclude, includeNone]);
  return (
    <div className="br-form">
      <label className="br-search">
        <Search />
        <input className="br-input" placeholder="Search — Tally, Success, Ginesys…" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search accounting or ERP software" />
      </label>
      <div className="br-options two">
        {list.map((e) => (
          <OptionCard key={e.id} selected={selected === e.id} onSelect={() => onPick(e)} icon={e.id === "none" ? undefined : <BookOpenText />} title={e.name}
            description={e.availability === "files" && e.id !== "custom" ? `${e.description} · via import/export files` : e.description} />
        ))}
        {!list.length ? <p className="br-subtle">Nothing matches “{query}”. Choose Other / Custom ERP.</p> : null}
      </div>
    </div>
  );
}

function ConnectionCard({ connection, primary, canOperate }: { connection: ErpConnectionView; primary: boolean; canOperate: boolean }) {
  const { run, pending } = useAction();
  const c = connection;
  const isBridge = c.mode !== "vendor_api";
  return (
    <div className="br-card" style={{ padding: primary ? "24px 26px" : "20px 22px", display: "flex", flexDirection: "column", gap: 18 }}>
      <div className="br-item-top">
        <span className="br-item-icon"><BookOpenText /></span>
        <div className="br-row-main">
          <div className="br-title-row" style={{ gap: 10 }}>
            <h3 className={primary ? "br-h2" : "br-h3"}>{c.name}</h3>
            <Badge tone={c.tone}>{c.statusLabel}</Badge>
          </div>
          <div className="br-subtle" style={{ marginTop: 2 }}>
            {c.lastSyncAt ? <>Last synced <TimeAgo iso={c.lastSyncAt} /></> : c.lastHealthAt ? <>Checked <TimeAgo iso={c.lastHealthAt} /></> : c.status === "pending_setup" ? (c.deviceId ? "Waiting for the first check" : "Choose the computer it runs on") : "Not synced yet"}
            {c.deviceName ? <> · {c.deviceName}{c.deviceOnline ? "" : " (offline)"}</> : null}
          </div>
        </div>
      </div>

      {c.error ? (
        <div className="br-callout urgent"><AlertTriangle /><div><strong>{c.error.title}</strong>{c.error.body}</div></div>
      ) : null}

      <div className="br-facts">
        {c.facts.slice(0, primary ? 4 : 3).map((f) => <div className="br-fact" key={f.label}><span>{f.label}</span><strong>{f.value}</strong></div>)}
        {primary && c.lastSyncAt ? <div className="br-fact"><span>Last sync</span><strong><DayTime iso={c.lastSyncAt} /></strong></div> : null}
      </div>

      <div className="br-actions">
        {isBridge ? <button type="button" className={`br-btn ${primary ? "primary" : ""}`} disabled={!canOperate || !c.deviceId || !!pending} onClick={() => run(`/api/bridge/erp/${c.id}`, { action: "sync" }, { success: `Syncing ${c.name}` })}><RefreshCw />Sync now</button> : null}
        <Link className="br-btn" href={c.provider === "zoho_books" ? `${threadfloAppOrigin()}/more/settings/bridge/zoho` : `/erp/${c.id}`}><Settings2 />Manage</Link>
      </div>
    </div>
  );
}

export function ErpView({ ctx, connections }: { ctx: BridgeContext; connections: ErpConnectionView[] }) {
  const router = useRouter();
  const primary = connections.find((c) => c.isPrimary) ?? connections[0];
  const others = connections.filter((c) => c !== primary);
  return (
    <>
      <AutoRefresh ms={15_000} />
      <PageHeader title="ERP & Accounting" subtitle="Connect Threadflo to the systems your business already uses." />
      {primary ? (
        <>
          <Section title="Primary system">
            <ConnectionCard connection={primary} primary canOperate={ctx.canOperate} />
          </Section>
          {others.length ? (
            <Section title="Other connections">
              <div style={{ display: "grid", gap: 14 }}>
                {others.map((c) => <ConnectionCard key={c.id} connection={c} primary={false} canOperate={ctx.canOperate} />)}
              </div>
            </Section>
          ) : null}
          {ctx.canManage ? <div><Link className="br-btn ghost" href="/erp/add"><Plus />Add another system</Link></div> : null}
        </>
      ) : (
        <div className="br-card pad" style={{ display: "flex", flexDirection: "column", gap: 18 }}>
          <div>
            <h2 className="br-h2">What accounting or ERP software do you use?</h2>
            <p className="br-muted" style={{ marginTop: 4 }}>We&apos;ll make it your primary system. You can connect more later.</p>
          </div>
          {ctx.canManage
            ? <ErpPicker includeNone={false} onPick={(e) => router.push(`/erp/add?provider=${e.id}`)} />
            : <p className="br-muted">Ask an owner or admin to connect your accounting software.</p>}
        </div>
      )}
      <a className="br-btn" href={`${threadfloAppOrigin()}/more/settings/bridge/zoho`}>Manage Zoho Books · cloud connection</a>
      <p className="br-subtle">Your business keeps running in Threadflo. Bridge passes the accounting side — sales, purchases, returns — to the systems connected here.</p>
    </>
  );
}
