import { redirect } from "next/navigation";

export default function WorkRedirect() {
  redirect("/production?tab=timeline");
}
