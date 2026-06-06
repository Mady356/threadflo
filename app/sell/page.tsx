import { redirect } from "next/navigation";

export default function SellRedirect() {
  redirect("/sales?tab=catalogue");
}
