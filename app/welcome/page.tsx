import { redirect } from "next/navigation";
import { Welcome } from "@/components/auth/Welcome";
import { googleSignInOn } from "@/lib/auth/google";
import { isHostedHqDeployment } from "@/lib/observability/hosted-hq-config";

export default function WelcomePage() {
  // Without Google the welcome screen adds nothing to Log in.
  if (!googleSignInOn() || isHostedHqDeployment()) redirect("/login");
  return <Welcome />;
}
