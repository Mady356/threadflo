"use client";
import dynamic from "next/dynamic";
import { useState } from "react";
import { SearchInput } from "./ui";

const Scanner = dynamic(
  () => import("@/components/os/ProductCodeScannerDialog").then(module => module.ProductCodeScannerDialog),
  { ssr: false },
);

export function StockSearch({ value, onChange, placeholder }: {
  value: string;
  onChange: (query: string) => void;
  placeholder: string;
}) {
  const [scanning, setScanning] = useState(false);
  return (
    <>
      <SearchInput value={value} onChange={onChange} placeholder={placeholder}
        maxLength={160} onScan={() => setScanning(true)} scanLabel="Scan item or reference" />
      {scanning && (
        <Scanner open title="Scan item or reference" onClose={() => setScanning(false)}
          onScanValue={async code => {
            if (code.length > 160) return false;
            onChange(code);
            return true;
          }} />
      )}
    </>
  );
}
