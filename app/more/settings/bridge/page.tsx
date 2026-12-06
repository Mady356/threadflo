import { redirect } from "next/navigation";
import { BridgePermissionScreen, MobileBridgeSettings } from "@/components/bridge/MobileBridgeSettings";
import { getBridgePageAccess } from "@/lib/bridge/context";
import { listDevices } from "@/lib/bridge/service";
import type { DeviceView } from "@/lib/bridge/types";
import { windowsBridgeRelease } from "@/lib/bridge/windows-release";

export const dynamic = "force-dynamic";

export default async function Page() {
  const access = await getBridgePageAccess();
  if (!access.authenticated) redirect("/login?next=%2Fmore%2Fsettings%2Fbridge");
  if (!access.context?.canManage) return <BridgePermissionScreen />;

  let devices: DeviceView[] = [];
  let backendError = false;
  try {
    devices = (await listDevices(access.context)).devices;
  } catch (error) {
    backendError = true;
    console.error("[bridge settings] Could not load devices. Verify Bridge migration 053 and service-role configuration.", error);
  }
  const release = windowsBridgeRelease(access.context.businessId);
  const windowsDownload = release ? { version: release.version, downloadPath: release.downloadPath } : null;
  return <MobileBridgeSettings devices={devices} backendError={backendError} windowsDownload={windowsDownload} />;
}
