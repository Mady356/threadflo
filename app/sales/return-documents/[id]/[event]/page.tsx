import { SalesReturnDocumentView } from "@/components/threadflo/sales/SalesReturnDocumentView";

export default async function Page({
  params,
}: {
  params: Promise<{ id: string; event: string }>;
}) {
  const { id, event } = await params;
  return <SalesReturnDocumentView key={id + event} visit={id} event={event} />;
}
