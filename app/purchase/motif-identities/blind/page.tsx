import { BlindedMotifReview } from "@/components/vision/motif-identities/BlindedMotifReview";
import { motifIdentitiesEnabled } from "@/lib/vision/motif-identities";
import "@/components/vision/saree-capture/saree-capture.css";
import "@/components/vision/motif-identities/motif-identities.css";

export default async function BlindedMotifReviewPage({ searchParams }: { searchParams: Promise<{ entity?: string }> }) {
  if (!motifIdentitiesEnabled()) return <main className="gpc"><p className="gpc-note">Motif identities are off.</p></main>;
  const query = await searchParams;
  return <BlindedMotifReview entityId={query.entity || ""} />;
}
