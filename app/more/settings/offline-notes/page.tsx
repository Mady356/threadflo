import { OfflineNotesReview } from "@/components/pwa/OfflineNotesReview";
import { MoreSurface } from "@/components/threadflo/MoreSurface";

export default function Page() {
  return (
    <MoreSurface title="Offline notes" back="/more/settings">
      <OfflineNotesReview />
    </MoreSurface>
  );
}
