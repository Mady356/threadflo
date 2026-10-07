import { notFound } from "next/navigation";
import { PrintRequestCard } from "@/components/bridge/jobs";
import { AutoRefresh, PageHeader } from "@/components/bridge/ui";
import { requireBridgeContext } from "@/lib/bridge/context";
import { getPrintRequest } from "@/lib/bridge/service";

/** Deep link for a print request created in Threadflo (e.g. from a push notification). */
export default async function PrintRequestPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const ctx = await requireBridgeContext();
  const found = await getPrintRequest(ctx, id);
  if (!found) notFound();
  return (
    <>
      <AutoRefresh ms={5000} />
      <PageHeader title="Print request" back={{ href: "/printers", label: "Printers & Barcodes" }} subtitle={found.job.status === "Completed" ? "All labels printed." : found.job.error?.title ?? "Printing runs on your Bridge computer, even when this page is closed."} />
      <PrintRequestCard request={found.request} canOperate={ctx.canOperate} />
    </>
  );
}
