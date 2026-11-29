import { InvoiceAccountingStatus } from "@/components/threadflo/InvoiceAccountingStatus";
export default async function Page({ params }: { params: Promise<{ visitId: string }> }) {
  const { visitId } = await params;
  return <InvoiceAccountingStatus key={visitId} visitId={visitId} />;
}
