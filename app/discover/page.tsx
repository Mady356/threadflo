import { redirect } from "next/navigation";

export default function DiscoverRedirect() {
  redirect("/messages?tab=suppliers");
}
