import { MotifCommerce } from "@/components/vision/motif-commerce/MotifCommerce";
import { motifCommerceEnabled } from "@/lib/vision/motif-commerce";
import { syntheticCommerceView } from "@/lib/vision/motif-commerce-fixture";
import { motifPromotionEnabled } from "@/lib/vision/motif-promotion";
import "@/components/vision/saree-capture/saree-capture.css";

export default async function MotifCommercePage({ searchParams }: { searchParams: Promise<{ preview?: string; entity?: string; identity?: string }> }) {
  const query = await searchParams;
  if (!motifCommerceEnabled()) return <main className="gpc"><p className="gpc-note">Motif commercial links are off.</p></main>;
  const promotion = motifPromotionEnabled();
  if (query.preview === "1") return <MotifCommerce preview={syntheticCommerceView()} promotion={promotion ? "preview" : "off"} />;
  return <MotifCommerce entityId={query.entity || ""} identityId={query.identity || ""} promotion={promotion ? "live" : "off"} />;
}
