import { redirect } from "next/navigation";

export default function SalesCataloguePage() {
  redirect("/sales?view=ready-to-sell");
}
