import { FinishSignIn } from "@/components/auth/FinishSignIn";
import { OrganizationRecovery } from "@/components/auth/OrganizationRecovery";
import { googleSignInOn } from "@/lib/auth/google";

/** Signed in, with no business open. */
export default function Page() {
  return googleSignInOn() ? <FinishSignIn /> : <OrganizationRecovery />;
}
