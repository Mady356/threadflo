import { redirect } from "next/navigation";
import { Setup } from "@/components/threadflo/Setup";
import { googleSignInOn } from "@/lib/auth/google";

export default function Page() {
  if (!googleSignInOn()) redirect("/more/settings");
  return <Setup />;
}
