import { notFound } from "next/navigation";
import { PinLookupPreview } from "@/components/geography/PinLookupPreview";
import { geographyPreviewAllowed } from "@/lib/geography/access";
import { AreaContext } from "@/components/geography/AreaContext";
import { DistrictDecisions } from "@/components/geography/DistrictDecisions";
import { loadContextDemo, loadDemoDirectory, loadDemoOrders, loadV3Demo } from "@/lib/geography/demo-directory";

export const dynamic = "force-dynamic";
export const metadata = { title: "Threadflo · PIN geography preview", robots: { index: false, follow: false } };

export default async function Page() {
  if (!await geographyPreviewAllowed()) notFound();
  const directory = await loadDemoDirectory();
  return <PinLookupPreview source={directory.source} coverage={directory.coverage} importReport={directory.report} demoCsv={await loadDemoOrders()}>
    <AreaContext demo={await loadContextDemo()} />
    <DistrictDecisions demo={await loadV3Demo()} />
  </PinLookupPreview>;
}
