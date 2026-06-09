import { redirect } from "next/navigation";

export default function NewProductRedirect() {
  redirect("/purchase?tab=inventory_master");
}
