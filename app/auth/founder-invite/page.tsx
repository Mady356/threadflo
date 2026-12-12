import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { hostedHqConfig } from "@/lib/observability/hosted-hq-config";
import { AcceptFounderInvite } from "./accept-founder-invite";

export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: "Accept HQ invitation | Threadflo",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

export default function Page() {
  const config = hostedHqConfig();
  if (!config || config.pilot) notFound();
  return <AcceptFounderInvite />;
}
