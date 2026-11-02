import { redirect } from "next/navigation";

export default function WelcomePage() {
  // Preserve the current email verification and organization recovery flow.
  redirect("/login");
}
