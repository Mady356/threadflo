import { headers } from "next/headers";
import { LandingPage } from "@/components/marketing/LandingPage";
import { ResumeLastScreen } from "@/components/threadflo/LastScreen";
import { isMarketingHost } from "@/lib/marketing";

export default async function Page() {
  const requestHeaders = await headers();
  const marketing = requestHeaders.get("x-threadflo-surface") === "marketing"
    || isMarketingHost(requestHeaders.get("host"));
  return marketing ? <LandingPage /> : <ResumeLastScreen />;
}
