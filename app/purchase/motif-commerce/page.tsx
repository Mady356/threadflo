import { MotifCommerce } from "@/components/vision/motif-commerce/MotifCommerce";
import { motifCommerceEnabled } from "@/lib/vision/motif-commerce";
import { syntheticCommerceView } from "@/lib/vision/motif-commerce-fixture";
import { motifPromotionAvailable } from "@/lib/vision/motif-promotion";
import { syntheticPromotionView } from "@/lib/vision/motif-promotion-fixture";
import { MotifPromotion } from "@/components/vision/motif-promotion/MotifPromotion";
import "@/components/vision/motif-identities/motif-identities.css";
import "@/components/vision/saree-capture/saree-capture.css";

export default async function MotifCommercePage({ searchParams }: { searchParams: Promise<{ preview?: string; entity?: string; identity?: string; product?: string }> }) {
  const query = await searchParams;
  if (!motifCommerceEnabled()) return <main className="gpc"><p className="gpc-note">Motif commercial links are off.</p></main>;
  const promotion = motifPromotionAvailable();
  // Opened from the Product Passport: one product's promotion history, even when no motif row shows that product any more.
  if (promotion && query.product && !query.identity) return (
    <main className="gpc mid">
      <header className="gpc-top"><p className="gpc-kicker">Product Passport</p><h1>Motif attribute promotions</h1></header>
      <p className="gpc-note">Values promoted into this product&apos;s Passport from reviewed motif evidence, with who requested, approved and corrected them. New requests start from a motif&apos;s product list.</p>
      <section><MotifPromotion productId={query.product} decisionId={null} requestable={false} standalone productName="This product" preview={query.preview === "1" ? syntheticPromotionView(query.product) : null} /></section>
    </main>
  );
  if (query.preview === "1") return <MotifCommerce preview={syntheticCommerceView()} promotion={promotion ? "preview" : "off"} />;
  return <MotifCommerce entityId={query.entity || ""} identityId={query.identity || ""} promotion={promotion ? "live" : "off"} />;
}
