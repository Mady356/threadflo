import { notFound } from "next/navigation";
import { SmartCaptureLocalTest } from "@/components/vision/SmartCaptureLocalTest";
import { SmartCapturePurchaseLocalTest } from "@/components/vision/SmartCapturePurchaseLocalTest";
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ purchase?: string }>;
}) {
  if (
    process.env.NODE_ENV !== "development" ||
    process.env.NEXT_PUBLIC_SUPABASE_URL
  )
    notFound();
  return (await searchParams).purchase === "1" ? (
    <SmartCapturePurchaseLocalTest />
  ) : (
    <SmartCaptureLocalTest />
  );
}
