import { InstallAppSettings } from "@/components/pwa/InstallAppPrompt";
import { MoreSurface } from "@/components/threadflo/MoreSurface";

export default function Page() {
  return (
    <MoreSurface title="Install threadflo" back="/more/settings">
      <InstallAppSettings />
    </MoreSurface>
  );
}
