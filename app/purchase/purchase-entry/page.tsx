import { Suspense } from "react";
import { voiceOn } from "@/lib/voice/release";
import { Entry } from "./Entry";
// Read on each request, so the listening strip follows THREADFLO_VOICE without a new build.
export const dynamic = "force-dynamic";
export default function Page() {
  return (
    <Suspense fallback={null}>
      <Entry voice={voiceOn()} />
    </Suspense>
  );
}
