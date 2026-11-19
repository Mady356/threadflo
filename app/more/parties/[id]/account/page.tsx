import { PartyAccount } from "@/components/threadflo/PartyAccount";
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  return <PartyAccount id={(await params).id} kind="supplier" />;
}
