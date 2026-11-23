import { MotifReview } from "@/components/vision/motif-review/MotifReview";
import { motifGalleryEnabled } from "@/lib/vision/motif-gallery";
import "@/components/vision/saree-capture/saree-capture.css";

export default function MotifReviewPage() {
  if (!motifGalleryEnabled()) return <main className="gpc"><p className="gpc-note">Motif reference review is off.</p></main>;
  return <MotifReview preview />;
}
