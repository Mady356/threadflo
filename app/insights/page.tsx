import { redirect } from "next/navigation";

export default function InsightsRedirect() {
  redirect("/inventory?tab=analysis");
}
