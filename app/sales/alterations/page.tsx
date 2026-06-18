import { redirect } from "next/navigation";

export default function SalesAlterationsPage() {
  redirect("/sales?view=alteration-pending");
}
