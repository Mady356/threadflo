export type MoreConnection = {
  id: string;
  name: string;
  provider: string;
  status: string;
  statusLabel: string;
  company: string | null;
  deviceName: string | null;
  syncLabel?: string | null;
  manageHref?: string;
};
export function connectionPresentation(count: number) {
  return count >= 4 ? "directory" : count > 0 ? "inline" : "empty";
}
