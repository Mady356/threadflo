import { Suspense } from "react";
import { isHostedHqDeployment } from "@/lib/observability/hosted-hq-config";
import { AuthForm } from "@/components/auth/AuthForm";

export default function LoginPage() {
  return (
    <Suspense fallback={null}>
      <AuthForm mode="login" founderOnly={isHostedHqDeployment()} />
    </Suspense>
  );
}
