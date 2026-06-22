// DEPRECATED - redirects to /sales
import { redirect } from "next/navigation";

export default function CataloguePage() {
  redirect("/sales");
}
