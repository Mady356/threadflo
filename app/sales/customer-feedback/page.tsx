import { redirect } from "next/navigation";

export default function SalesCustomerFeedbackPage() {
  redirect("/sales?view=shown-recently");
}
