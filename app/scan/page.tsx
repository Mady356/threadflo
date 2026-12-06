"use client";
import { useSearchParams, useRouter } from "next/navigation";
import { ProductCodeScannerDialog } from "@/components/os/ProductCodeScannerDialog";
export default function ScanPage() {
  const params = useSearchParams(),
    router = useRouter();
  const deep = params.get("code") || params.get("q") || "";
  return (
    <ProductCodeScannerDialog
      open
      workflow="find"
      initialCode={params.get("scanLabel") || deep}
      autoLookup={Boolean(deep && !params.has("scanLabel"))}
      onClose={() => router.push("/more")}
    />
  );
}
