import { MotifCommerce } from "@/components/vision/motif-commerce/MotifCommerce";
import { motifCommerceEnabled } from "@/lib/vision/motif-commerce";
import { syntheticCommerceView } from "@/lib/vision/motif-commerce-fixture";
import "@/components/vision/saree-capture/saree-capture.css";

export default async function MotifCommercePage({ searchParams }: { searchParams: Promise<{ preview?: string; entity?: string; identity?: string }> }) {
  const query = await searchParams;
  if (!motifCommerceEnabled()) return <main className="gpc"><p className="gpc-note">Motif commercial links are off.</p></main>;
  if (query.preview === "1") return <MotifCommerce preview={syntheticCommerceView()} />;
  return <MotifCommerce entityId={query.entity || ""} identityId={query.identity || ""} />;
}
