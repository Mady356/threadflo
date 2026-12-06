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
      onClose={() => {
        const caller = params.get("backTo");
        if (caller?.startsWith("/") && !caller.startsWith("//")) {
          try {
            const from = new URL(caller, window.location.origin);
            if (
              from.origin === window.location.origin &&
              !from.pathname.startsWith("/scan")
            ) {
              router.replace(from.pathname + from.search);
              return;
            }
          } catch {
            /* Invalid return paths use the workspace destination. */
          }
        }
        router.replace("/more");
      }}
    />
  );
}
