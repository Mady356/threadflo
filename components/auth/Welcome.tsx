"use client";
import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { ActionLink } from "@/components/threadflo/ui";
import { useAuth } from "@/lib/auth";
import { GoogleButton } from "./GoogleButton";
import { StartScreen } from "./StartScreen";

export function Welcome() {
  const auth = useAuth(), router = useRouter();
  useEffect(() => {
    if (auth.status === "authenticated") router.replace(auth.needsRecovery ? "/auth/recovery" : "/");
  }, [auth.needsRecovery, auth.status, router]);
  return <StartScreen title="Purchase, production and sales in one place" node="3173:2475"
    footer={<><GoogleButton disabled={auth.status === "loading"} /><ActionLink variant="navigation" className="tf-start-other" href="/login">Use email and a password</ActionLink>
      <p className="tf-start-legal"><a href="/legal/privacy">Privacy</a> · <a href="/legal/terms">Terms</a></p></>}>
    <p className="tf-start-lead">Record the work on your phone as it happens. Each person signs in as themselves.</p>
    <div className="tf-start-spacer" />
    <p>Were you added to a business? Open the link you were sent.</p>
  </StartScreen>;
}
