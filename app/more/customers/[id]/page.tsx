import { CustomerMasterDetail } from "@/components/threadflo/Customers";
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  return <CustomerMasterDetail id={(await params).id} />;
}
