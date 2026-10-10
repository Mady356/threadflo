import { Suspense } from "react";
import { CommsInbox } from "@/components/communications/Inbox";
export default function Page() {
  return <Suspense fallback={null}><CommsInbox /></Suspense>;
}
