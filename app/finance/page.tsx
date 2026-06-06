import { redirect } from "next/navigation";

export default function FinanceRedirect() {
  redirect("/accounting?tab=exports");
}
