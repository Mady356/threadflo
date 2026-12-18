import { Laptop, Monitor } from "lucide-react";
import { PageHeader } from "@/components/bridge/ui";
import { getBridgePageAccess } from "@/lib/bridge/context";
import { windowsBridgeRelease } from "@/lib/bridge/windows-release";

export default async function DownloadPage() {
  const { context } = await getBridgePageAccess();
  const windows = context?.canManage ? windowsBridgeRelease(context.businessId) : null;
  const mac = process.env.NEXT_PUBLIC_BRIDGE_MAC_URL?.trim();
  return (
    <>
      <PageHeader title="Get Threadflo Bridge" back={{ href: "/devices", label: "Devices" }} subtitle="A small app that runs in the system tray of the computer your printers and accounting software use." />
      <div className="br-cards" style={{ maxWidth: 760 }}>
        <div className="br-card br-item">
          <div className="br-item-top"><span className="br-item-icon"><Monitor /></span><div><div className="br-item-name">Windows 10 and 11</div><div className="br-item-meta">Printing, barcodes, TallyPrime and local ERPs</div></div></div>
          {windows ? <a className="br-btn primary" href={windows.downloadPath}>Download Bridge {windows.version} for Windows</a> : <p className="br-subtle">The Windows installer isn&apos;t published yet. Ask the Threadflo team for the current build.</p>}
        </div>
        <div className="br-card br-item">
          <div className="br-item-top"><span className="br-item-icon"><Laptop /></span><div><div className="br-item-name">macOS</div><div className="br-item-meta">Printing and barcodes</div></div></div>
          {mac ? <a className="br-btn" href={mac}>Download for Mac</a> : <p className="br-subtle">The Mac build isn&apos;t published yet.</p>}
        </div>
      </div>
      <ol className="br-steps" style={{ maxWidth: 760 }}>
        <li>Run the installer. Bridge starts in the system tray and opens its pairing window.</li>
        <li>In Devices, press Pair device and type the code into Bridge.</li>
        <li>That&apos;s it — Bridge starts with the computer and works in the background.</li>
      </ol>
    </>
  );
}
