import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { requireOperatorUser } from "@/lib/observability/access";
import { pwaEnvironment } from "@/lib/pwa-release";
import { ControlRoom } from "./control-room";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Control Room | Threadflo",
  robots: { index: false, follow: false },
};

export default async function Page() {
  if (!await requireOperatorUser()) notFound();
  return <ControlRoom environment={pwaEnvironment} />;
}
