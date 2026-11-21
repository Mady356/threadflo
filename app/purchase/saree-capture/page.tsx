import { SareeCapture } from "@/components/vision/saree-capture/SareeCapture";
import { guidedCaptureEnabled } from "@/lib/vision/guided-capture";

export default async function Page({ searchParams }: { searchParams: Promise<{ step?: string }> }) {
  const step = (await searchParams).step;
  if (!guidedCaptureEnabled()) {
    return <main className="gpc"><p>Specialist saree capture is off.</p></main>;
  }
  const initialStep = step === "annotate" || step === "coverage" || step === "camera" ? step : "views";
  return <SareeCapture preview initialStep={initialStep} draftId="draft-synthetic" lineId="line-synthetic" entityId="entity-synthetic" label="Synthetic test saree" onClose={() => {}} />;
}
