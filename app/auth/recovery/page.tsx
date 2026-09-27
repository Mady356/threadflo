"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { Screen, Alert } from "@/components/threadflo/ui";
import { useAuth } from "@/lib/auth";

export default function OrganizationRecoveryPage() {
  const auth = useAuth();
  const router = useRouter();

  async function logout() {
    await auth.signOut();
    router.replace("/login");
  }

  return (
    <Screen title="Finish organization setup" detail>
      <Alert title="We could not finish creating your organization">
        This email is verified, but the organization name from signup is missing. Threadflo will not attach this account to another organization.
      </Alert>
      <p className="tf-sub">Create an organization with a different email, or contact support if this account is yours.</p>
      {auth.user?.businessId ? <Link className="tf-button tf-primary" href="/">Open Threadflo</Link> : null}
      <div className="tf-auth-footer">
        <button className="tf-button" type="button" onClick={() => void logout()}>Log out</button>
      </div>
    </Screen>
  );
}
