import { JoinBusiness } from "@/components/threadflo/JoinBusiness";

export default async function JoinPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return <JoinBusiness token={token} />;
}
