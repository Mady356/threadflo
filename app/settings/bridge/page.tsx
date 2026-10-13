import { notFound } from "next/navigation";
import { requireBridgeContext } from "@/lib/bridge/context";
import { RegisterComputer } from "@/components/bridge/RegisterComputer";
export default async function Page() {
  const ctx = await requireBridgeContext(); if (!ctx.canManage || !ctx.userId) notFound();
  return <main className="p-6"><h1 className="font-display text-3xl mb-4">Connect a shop computer</h1><RegisterComputer/></main>;
}
