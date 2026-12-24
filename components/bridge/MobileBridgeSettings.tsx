import { Alert, Badge, Empty, Photo, Row, Screen } from "@/components/threadflo/ui";
import { MonitorCog } from "lucide-react";
import type { BridgeNotice } from "@/lib/bridge/attention";
import { timeAgo } from "@/lib/bridge/format";
import type { DeviceView } from "@/lib/bridge/types";
import type { SetupCheckView } from "@/lib/bridge/setup-check";
import { RegisterComputer } from "./RegisterComputer";
import { SetupCheck } from "./SetupCheck";

export const BRIDGE_PERMISSION_MESSAGE = "Only an owner or admin can connect a shop computer.";

function lastSeenLabel(iso: string | null) {
  if (!iso) return "Never seen";
  return `Last seen ${timeAgo(iso)}`;
}

const NOTICE_TONE = { healthy: "neutral", attention: "watch", error: "urgent" } as const;

export function BridgePermissionScreen({ message = BRIDGE_PERMISSION_MESSAGE }: { message?: string }) {
  return (
    <Screen title="Threadflo Bridge" back="/more/settings" detail>
      <div className="tf-card tf-bridge-intro">
        <p>{message}</p>
      </div>
    </Screen>
  );
}

export function MobileBridgeSettings({ devices, notices = [], setupCheck = null, week = null, backendError = false, windowsDownload }: {
  devices: DeviceView[];
  notices?: BridgeNotice[];
  setupCheck?: SetupCheckView | null;
  week?: string | null;
  backendError?: boolean;
  windowsDownload?: { version: string; downloadPath: string } | null;
}) {
  return (
    <Screen title="Threadflo Bridge" back="/more/settings" detail>
      <div className="tf-card tf-bridge-intro">
        <p>Connect this business to printers, barcode printers and accounting software on a shop computer, or cloud accounting with Zoho Books.</p>
      </div>

      {windowsDownload ? (
        <div className="tf-card tf-bridge-intro">
          <a className="tf-button tf-primary" href={windowsDownload.downloadPath}>
            Download Bridge {windowsDownload.version} for Windows
          </a>
        </div>
      ) : null}

      {notices.length ? (
        <div className="tf-stack" data-testid="bridge-status">
          <div className="tf-eyebrow">Status</div>
          {notices.map((notice) => (
            <Alert key={notice.id} title={notice.title} tone={NOTICE_TONE[notice.tone]}>
              <p>{notice.body}</p>
            </Alert>
          ))}
        </div>
      ) : null}

      {week && !backendError ? (
        <div className="tf-card tf-bridge-intro" data-testid="bridge-week">
          <strong>Last 7 days</strong>
          <p>{week}</p>
        </div>
      ) : null}

      {setupCheck && !backendError ? <SetupCheck initial={setupCheck} /> : null}

      <div className="tf-stack">
        <div className="tf-eyebrow">Connected computers</div>
        {backendError ? (
          <div className="tf-card tf-bridge-intro" role="alert">
            <strong>Connected computers are temporarily unavailable.</strong>
            <p>Try again after the Bridge backend is configured.</p>
            {process.env.NODE_ENV !== "production" ? <p>Development: verify the service-role configuration and apply Bridge migration 053.</p> : null}
          </div>
        ) : devices.length ? (
          <div className="tf-list">
            {devices.map((device) => (
              <Row
                key={device.id}
                title={device.name}
                photo={<Photo icon={<MonitorCog />} />}
                meta={[
                  device.online ? "Online now" : lastSeenLabel(device.lastSeenAt),
                  device.tools.length ? device.tools.join(", ") : null,
                ].filter(Boolean).join(" · ")}
                end={<Badge tone={device.online ? "healthy" : "neutral"}>{device.online ? "Online" : "Offline"}</Badge>}
              />
            ))}
          </div>
        ) : (
          <div className="tf-card tf-bridge-empty">
            <Empty title="No computers connected">
              Install Threadflo Bridge on the computer that runs your printers or accounting software.
            </Empty>
          </div>
        )}
      </div>

      {!backendError ? <div className="tf-list"><Row title="Entries for Tally" meta="Check what goes to Tally, and what went today" href="/more/settings/bridge/tally" /></div> : null}
      {!backendError ? <div className="tf-list"><Row title="Existing Tally shop data" meta="Import, review and reconcile your shop records" href="/more/settings/bridge/shop" /></div> : null}
      <div className="tf-list"><Row title="Zoho Books" meta="Cloud accounting · no shop computer needed" href="/more/settings/bridge/zoho" /></div>
      {!backendError ? <RegisterComputer hasDevices={devices.length > 0} /> : null}
    </Screen>
  );
}
