import { redirect } from "next/navigation";

export default function SalesRecordSalePage() {
  redirect("/sales?view=record-sale");
}
