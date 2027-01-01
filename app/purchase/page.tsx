import { PurchaseHome } from "@/components/threadflo/purchase-entry/PurchaseHome";
import { voiceOn } from "@/lib/voice/release";
// Read on each request, so the mic follows THREADFLO_VOICE without a new build.
export const dynamic = "force-dynamic";
export default function Page() { return <PurchaseHome voice={voiceOn()} />; }
