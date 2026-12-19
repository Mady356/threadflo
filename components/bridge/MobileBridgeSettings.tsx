import { Badge, Empty, Photo, Row, Screen } from "@/components/threadflo/ui";
import { MonitorCog } from "lucide-react";
import type { DeviceView } from "@/lib/bridge/types";
import { RegisterComputer } from "./RegisterComputer";

export const BRIDGE_PERMISSION_MESSAGE = "Only an owner or admin can connect a shop computer.";

function lastSeenLabel(iso: string | null) {
  if (!iso) return "Never seen";
  return `Last seen ${new Intl.DateTimeFormat("en-IN", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "UTC",
  }).format(new Date(iso))} UTC`;
}

export function BridgePermissionScreen() {
  return (
    <Screen title="Threadflo Bridge" back="/more/settings" detail>
      <div className="tf-card tf-bridge-intro">
        <p>{BRIDGE_PERMISSION_MESSAGE}</p>
      </div>
    </Screen>
  );
}

export function MobileBridgeSettings({ devices, backendError = false, windowsDownload }: {
  devices: DeviceView[];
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
                  `${device.online ? "Online" : "Offline"} · ${lastSeenLabel(device.lastSeenAt)}`,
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

      {!backendError ? <div className="tf-list"><Row title="Existing Tally shop data" meta="Import, review and reconcile your shop records" href="/more/settings/bridge/shop" /></div> : null}
      <div className="tf-list"><Row title="Zoho Books" meta="Cloud accounting · no shop computer needed" href="/more/settings/bridge/zoho" /></div>
      {!backendError ? <RegisterComputer hasDevices={devices.length > 0} /> : null}
    </Screen>
  );
}
