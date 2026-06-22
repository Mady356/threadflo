// DEPRECATED - redirects to /sales
import { redirect } from "next/navigation";

export default function SellPage() {
  redirect("/sales");
}
