import "server-only";

export const BRIDGE_RELEASE_BUCKET = "bridge-releases";
export const BRIDGE_DOWNLOAD_EXPIRY_SECONDS = 120;
const windowsVersion = /^(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})$/;

export function windowsBridgeRelease(businessId: string) {
  const configured = process.env.THREADFLO_BRIDGE_WINDOWS_RELEASE;
  if (!configured) return null;

  let candidate: unknown;
  try {
    candidate = JSON.parse(configured);
  } catch {
    return null;
  }
  if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) return null;

  const { version, sha256, publisher, businessIds } = candidate as Record<string, unknown>;
  if (
    typeof version !== "string" || !windowsVersion.test(version) ||
    typeof sha256 !== "string" || !/^[a-f0-9]{64}$/.test(sha256) ||
    typeof publisher !== "string" || !publisher.trim() ||
    !Array.isArray(businessIds) || !businessIds.includes(businessId)
  ) return null;

  const filename = `Threadflo-Bridge-Setup-${version}-x64.exe`;
  return {
    version,
    sha256,
    publisher: publisher.trim(),
    filename,
    objectPath: `windows-x64/${version}/${sha256}/${filename}`,
    downloadPath: `/api/bridge/download/windows/${version}`,
  };
}
