import { ProductionSource } from "@/components/threadflo/ProductionSource";
export default async function Page({
  params,
}: {
  params: Promise<{ kind: string; id: string }>;
}) {
  const { id, kind } = await params;
  return <ProductionSource id={id} kind={kind} />;
}
