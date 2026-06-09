import { redirect } from "next/navigation";

export default function OrdersRedirect() {
  redirect("/purchase?tab=purchases");
}
