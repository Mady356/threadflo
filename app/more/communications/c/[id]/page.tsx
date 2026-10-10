import { Suspense } from "react";
import { CommsConversation } from "@/components/communications/Conversation";
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <Suspense fallback={null}><CommsConversation id={id} /></Suspense>;
}
