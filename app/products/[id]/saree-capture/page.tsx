import { guidedCaptureEnabled } from "@/lib/vision/guided-capture";
import ProductSareeCapture from "./ProductSareeCapture";

// Integration audit P1-3: a product-scoped session, so its motif crops can reach the gallery, identities, links and promotion.
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!guidedCaptureEnabled()) return <main className="gpc"><p>Specialist saree capture is off.</p></main>;
  return <ProductSareeCapture id={id} />;
}
