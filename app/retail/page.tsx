import { redirect } from "next/navigation";

export default function RetailRedirect() {
  redirect("/sales?tab=catalogue");
}
