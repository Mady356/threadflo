import { redirect } from "next/navigation";

export default function SalesAnalysisPage() {
  redirect("/sales?view=analysis");
}
