import { redirect } from "next/navigation";

export default function SalesReturnsPage() {
  redirect("/sales?view=return-requested");
}
