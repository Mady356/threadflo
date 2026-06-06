import { redirect } from "next/navigation";

export default function JobworkRedirect() {
  redirect("/production?tab=timeline");
}
