import { redirect } from "next/navigation";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

const first = (value: string | string[] | undefined) => Array.isArray(value) ? value[0] : value;

export default async function ProductionQcCorrectionRedirect({ searchParams }: { searchParams: SearchParams }) {
  const params = await searchParams;
  const productId = first(params.product) || first(params.product_passport_id);
  redirect(productId ? `/production/passport/${encodeURIComponent(productId)}?action=correction` : "/production");
}
