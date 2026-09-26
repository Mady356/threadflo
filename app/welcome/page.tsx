import { Suspense } from "react";
import { Onboarding } from "@/components/threadflo/Onboarding";

export default function WelcomePage() {
  return (
    <Suspense fallback={<div className="tf-loading">Opening threadflo…</div>}>
      <Onboarding />
    </Suspense>
  );
}
