import { redirect } from "next/navigation";

export default function InwardRedirect() {
  redirect("/purchase?tab=purchases");
}
