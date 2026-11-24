import { StockJourney } from "@/components/threadflo/StockJourney";
export default async function Page({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  return <StockJourney id={id} />;
}
