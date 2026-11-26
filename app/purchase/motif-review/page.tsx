import { MotifReview } from "@/components/vision/motif-review/MotifReview";
import { motifGalleryEnabled } from "@/lib/vision/motif-gallery";
import "@/components/vision/saree-capture/saree-capture.css";

export default async function MotifReviewPage({ searchParams }: { searchParams: Promise<{ preview?: string; entity?: string }> }) {
  const query = await searchParams;
  if (!motifGalleryEnabled()) return <main className="gpc"><p className="gpc-note">Motif reference review is off.</p></main>;
  if (query.preview === "1") return <MotifReview preview />;
  return <MotifReview entityId={query.entity || ""} />;
}
