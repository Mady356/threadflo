import { PurchaseRecordDetails } from "@/components/threadflo/purchase-entry/PurchaseRecordDetails";
export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ event?: string; kind?: string; q?: string }>;
}) {
  const { id } = await params,
    query = await searchParams;
  return (
    <PurchaseRecordDetails
      purchaseId={id}
      eventId={query.event}
      kind={query.kind}
      registerQuery={query.q}
    />
  );
}
