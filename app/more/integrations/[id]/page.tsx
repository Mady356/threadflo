import { ConnectionDetail } from "@/components/threadflo/ConnectionDetail";
export default async function Page({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  return <ConnectionDetail id={id} />;
}
