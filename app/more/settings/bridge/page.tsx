import { redirect } from "next/navigation";
import { BridgePermissionScreen, MobileBridgeSettings } from "@/components/bridge/MobileBridgeSettings";
import { getBridgePageAccess } from "@/lib/bridge/context";
import { bridgeAttention, type BridgeNotice } from "@/lib/bridge/attention";
import { getOverview, listDevices, listPrinters } from "@/lib/bridge/service";
import { getSetupCheck, type SetupCheckView } from "@/lib/bridge/setup-check";
import type { DeviceView } from "@/lib/bridge/types";
import { getWeekSummary, weekSentence } from "@/lib/bridge/week-summary";
import { windowsBridgeRelease } from "@/lib/bridge/windows-release";

export const dynamic = "force-dynamic";

export default async function Page() {
  const access = await getBridgePageAccess();
  if (!access.authenticated) redirect("/login?next=%2Fmore%2Fsettings%2Fbridge");
  if (!access.context?.canManage) return <BridgePermissionScreen />;

  let devices: DeviceView[] = [];
  let notices: BridgeNotice[] = [];
  let setupCheck: SetupCheckView | null = null;
  let week: string | null = null;
  let backendError = false;
  try {
    devices = (await listDevices(access.context)).devices;
    if (devices.length) {
      // The status is extra: if it cannot be read, the computers still show.
      try {
        const [overview, printers] = await Promise.all([getOverview(access.context, true), listPrinters(access.context)]);
        notices = bridgeAttention({ overview, devices, printers: printers.printers, heldRequests: printers.incoming.length });
      } catch (error) {
        console.error("[bridge settings] Could not load Bridge status.", error);
      }
    }
    if (devices.length) week = await getWeekSummary(access.context).then(weekSentence).catch((error) => {
      console.error("[bridge settings] Could not load the week summary.", error);
      return null;
    });
    if (devices.length) setupCheck = await getSetupCheck(access.context).catch((error) => {
      console.error("[bridge settings] Could not load the setup check.", error);
      return null;
    });
  } catch (error) {
    backendError = true;
    console.error("[bridge settings] Could not load devices. Verify Bridge migration 053 and service-role configuration.", error);
  }
  const release = windowsBridgeRelease(access.context.businessId);
  const windowsDownload = release ? { version: release.version, downloadPath: release.downloadPath } : null;
  return <MobileBridgeSettings devices={devices} notices={notices} setupCheck={setupCheck} week={week} backendError={backendError} windowsDownload={windowsDownload} />;
}
