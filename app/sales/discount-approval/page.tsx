import { redirect } from "next/navigation";

export default function SalesDiscountApprovalPage() {
  redirect("/sales?view=discount-pending");
}
