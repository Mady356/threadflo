import { useEffect, useState } from "react";
import { BridgeAction, BridgeRow, ScreenTitle } from "./Chrome";
import type { DesktopAdapter, ZohoStatus } from "./adapter";

import { NativeZohoWorkspace } from "./NativeZohoWorkspace";
import { ZohoScreen, type Row } from "./ZohoScreen";
import type { ZohoReviewSession } from "@/lib/bridge/zoho/discovery";
export { ZohoScreen, type ZohoScreenModel } from "./ZohoScreen";
const PRODUCTION_ZOHO = "https://app.threadflo.in/more/settings/bridge/zoho";
export const zohoBrowserUrl = PRODUCTION_ZOHO;

/** Settings link follows the paired origin. An unparsable server stays on production. */
export function zohoSettingsUrl(server?: string | null) {
  try {
    const url = new URL(server || "https://app.threadflo.in");
    const host = url.hostname.toLowerCase();
    const loopback = host === "localhost" || host === "127.0.0.1" || host === "::1" || host === "print.localhost";
    if (url.username || url.password || (url.protocol !== "https:" && !(url.protocol === "http:" && loopback))) return PRODUCTION_ZOHO;
    return `${url.origin}/more/settings/bridge/zoho`;
  } catch {
    return PRODUCTION_ZOHO;
  }
}

/** OAuth stays in the signed-in browser; native management requires an explicit device grant. */
export function ZohoWorkspace({ back, status, refresh, adapter, server }: {
  adapter?: DesktopAdapter;
  back: () => void;
  status?: ZohoStatus | null;
  refresh: () => Promise<void>;
  server?: string | null;
}) {
  const zohoBrowserUrl = zohoSettingsUrl(server);
  const [waiting, setWaiting] = useState(false);
  const [checking, setChecking] = useState(false);
  const [disconnectCompany, setDisconnectCompany] = useState("");
  useEffect(() => setDisconnectCompany(""), [status?.company, status?.sync, status?.label]);
  useEffect(()=>{if(status?.label!=="Not connected")setWaiting(false);},[status?.label]);
  const [grant,setGrant]=useState<ZohoReviewSession|null>(null);
  useEffect(()=>{
    let current=true;
    if(!adapter?.zohoReview || !status || !["Connected","Setup incomplete"].includes(status.label)){setGrant(null);return;}
    const check=()=>adapter.zohoReview!("session","{}").then(value=>{if(current)setGrant(value as ZohoReviewSession|null);}).catch(()=>{if(current)setGrant(null);});
    void check();
    return ()=>{current=false;};
  },[adapter,status]);
  if(grant && adapter?.zohoReview) return <NativeZohoWorkspace key={grant.grant} initial={grant} request={adapter.zohoReview} back={back} browserUrl={zohoBrowserUrl}/>;
  const browserLink = (label: string, primary: boolean) => (
    <div className="bd-actions"><a href={zohoBrowserUrl} target="_blank" rel="noreferrer"
      className={`br-btn bd-action bd-wide ${primary ? "primary" : "secondary"}`}
      onClick={() => { if (status?.label === "Not connected") setWaiting(true); }}>{label}</a></div>
  );
  if (status?.label === "Not connected") {
    return <div className="bd-screen bd-zoho-connection">
      <ScreenTitle title="Zoho Books" back={waiting ? undefined : back} action={waiting &&
        <BridgeAction role="contextual" onClick={() => setWaiting(false)}>Cancel</BridgeAction>} />
      {waiting ? <>
        <h2>Waiting for authorization</h2>
        <p>Complete sign-in and consent in the browser window.</p>
        <p className="bd-muted">This screen updates automatically after authorization.</p>
        {browserLink("Open Zoho again",false)}
      </> : <>
        <BridgeRow title="Status" status={status.label} />
        <p>Connect your Zoho Books account to Threadflo.</p>
        {browserLink("Connect Zoho Books",true)}
        <p className="bd-muted">Sign in through Zoho and return here to finish setup.</p>
      </>}
    </div>;
  }
  if (status?.label === "Setup unavailable") {
    return <div className="bd-screen bd-zoho-connection">
      <ScreenTitle title="Zoho Books" back={back} />
      <h2>Setup unavailable</h2>
      <p>Zoho Books is not available for this workspace yet.</p>
      <p className="bd-muted">Contact Threadflo support to enable the connection.</p>
      <div className="bd-actions"><BridgeAction className="bd-wide" disabled={checking}
        onClick={async () => {setChecking(true); try {await refresh();} finally {setChecking(false);} }}>
        {checking ? "Checking…" : "Try again"}
      </BridgeAction></div>
    </div>;
  }
  if (status?.label === "Connected" && status.company && status.sync === "Setup incomplete") {
    return <div className="bd-screen bd-zoho-connection">
      <ScreenTitle title="Zoho Books" back={back} />
      <BridgeRow title="Status" status={status.label} />
      <BridgeRow title="Organization" detail={status.company} status="Selected" />
      <a className="bd-row bd-zoho-mapping" href={zohoBrowserUrl} target="_blank" rel="noreferrer">
        <span className="bd-row-copy"><strong>Account mapping</strong><small>Review before enabling sync</small></span>
        <span className="bd-row-status">Review <span aria-hidden="true">›</span></span>
      </a>
    </div>;
  }
  if (status?.label === "Connected" && status.company && status.sync === "Active for configured store") {
    if (disconnectCompany === status.company) {
      return <div className="bd-screen">
        <ScreenTitle title="Disconnect Zoho Books" back={() => setDisconnectCompany("")} />
        <h2>Disconnect {status.company}?</h2>
        <p className="bd-muted">New synchronization will stop. Existing accounting records remain in Zoho Books.</p>
        <p className="bd-warning">Resolve pending sync jobs before disconnecting. Confirm in Threadflo settings.</p>
        <div className="bd-actions">
          <a href={zohoBrowserUrl} target="_blank" rel="noreferrer" className="br-btn bd-action bd-wide destructive">Disconnect</a>
          <BridgeAction onClick={() => setDisconnectCompany("")}>Cancel</BridgeAction>
        </div>
      </div>;
    }
    const settingsRow = (title: string, detail: string, action: string) => (
      <a className="bd-row bd-zoho-mapping" href={zohoBrowserUrl} target="_blank" rel="noreferrer">
        <span className="bd-row-copy"><strong>{title}</strong><small>{detail}</small></span>
        <span className="bd-row-status">{action} <span aria-hidden="true">›</span></span>
      </a>
    );
    return <div className="bd-screen">
      <ScreenTitle title="Zoho Books" back={back} />
      <BridgeRow title="Connection" detail={status.company} status="Connected" />
      <BridgeRow title="Accounting sync" detail="New transactions" status="Active" />
      {settingsRow("Accounting setup", "Accounts, taxes and record links", "Manage")}
      {settingsRow("Sync activity", "Recent accounting jobs in Threadflo", "View")}
      <div className="bd-actions">
        <a href={zohoBrowserUrl} target="_blank" rel="noreferrer" className="br-btn bd-action bd-wide secondary" title="Manage automatic posting in Threadflo settings">Pause sync</a>
        <BridgeAction className="bd-wide bd-outlined" onClick={() => setDisconnectCompany(status.company!)}>Disconnect</BridgeAction>
      </div>
    </div>;
  }
  const rows: Row[] = [{title:"Status",status: status?.label || "Check in Threadflo"}];
  if (status?.company) rows.push({title:"Organization",detail:status.company});
  if (status?.sync) rows.push({title:"Accounting sync",status:status.sync});
  return <ZohoScreen back={back} model={{title:"Zoho Books",rows,footer:<>
    <p className="bd-muted">Connect and manage Zoho Books in Threadflo.</p>
    {browserLink("Open Threadflo settings",true)}
  </>}} />;
}
