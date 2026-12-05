import { notFound } from "next/navigation";
import Link from "next/link";
import { OpsReview } from "@/components/observability/OpsReview";
import { requireOperatorUser } from "@/lib/observability/access";
import { loadOpsReview } from "@/lib/observability/review";
import { Screen } from "@/components/threadflo/ui";

export const dynamic = "force-dynamic";

const MODULES = new Set(["purchase", "sales", "production", "inventory", "invoice", "search", "other"]);
const STATUSES = new Set(["open", "investigating", "resolved", "closed"]);

export default async function Page({ searchParams }: { searchParams: Promise<{ module?: string; status?: string }> }) {
  if (!await requireOperatorUser()) notFound();
  const params = await searchParams;
  const moduleName = params.module && MODULES.has(params.module) ? params.module : undefined;
  const status = params.status && STATUSES.has(params.status) ? params.status : undefined;
  const review = await loadOpsReview({ module: moduleName, status });
  if (!review.configured) return <Screen title="Reports">
    <p>Reports are unavailable right now.</p>
    <Link href="/internal/control-room" prefetch={false}>Open Control Room</Link>
  </Screen>;
  return <OpsReview issues={review.issues} signals={review.signals} friction={review.friction} module={moduleName || ""} status={status || ""} />;
}
