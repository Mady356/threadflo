"use client";

import { useMemo } from "react";
import { getProductLabelCodes, buildProductScanPath } from "@/lib/product-labels";
import { getCode128Bars, getQrMatrix, qrPath, qrSvgSize } from "@/lib/scannable-codes";
import type * as T from "@/lib/os-types";

export function Code128Svg({ value, height = 54 }: { value: string; height?: number }) {
  const barcode = useMemo(() => getCode128Bars(value), [value]);
  return (
    <svg viewBox={`0 0 ${barcode.width} ${height}`} role="img" aria-label={`Barcode ${value}`} className="h-14 w-full">
      <rect width={barcode.width} height={height} fill="#fff" />
      {barcode.bars.map((bar, index) => (
        <rect key={`${bar.x}-${index}`} x={bar.x} y={0} width={bar.width} height={height} fill="#000" />
      ))}
    </svg>
  );
}

export function QrCodeSvg({ value, title = "Product Passport QR" }: { value: string; title?: string }) {
  const matrix = useMemo(() => getQrMatrix(value), [value]);
  return (
    <svg viewBox={`0 0 ${qrSvgSize} ${qrSvgSize}`} role="img" aria-label={title} className="h-full w-full">
      <rect width={qrSvgSize} height={qrSvgSize} fill="#fff" />
      <path d={qrPath(matrix)} fill="#000" />
    </svg>
  );
}

export function ProductPassportPrintLabel({
  product,
  businessName,
  scanOrigin,
  currentVersion,
  jobs,
  qcRecords,
  saleLines,
  saleEntries,
  interactions,
  purchases,
  purchaseLines,
  locationName,
  internal = true,
}: {
  product: T.Product;
  businessName: string;
  scanOrigin?: string;
  currentVersion?: T.ProductVersion | null;
  jobs?: T.ProductionJob[];
  qcRecords?: T.QCRecord[];
  saleLines?: T.SaleLineItem[];
  saleEntries?: T.SaleEntry[];
  interactions?: T.CustomerInteraction[];
  purchases?: T.PurchaseEntry[];
  purchaseLines?: T.PurchaseLineItem[];
  locationName?: string | null;
  internal?: boolean;
}) {
  const codes = getProductLabelCodes(product);
  const scanPath = buildProductScanPath(product, { currentVersion, jobs, qcRecords, saleLines, saleEntries, interactions, purchases, purchaseLines });
  const origin = scanOrigin || (typeof window !== "undefined" ? window.location.origin : "");
  const scanUrl = `${origin}${scanPath}`;

  return (
    <div className="break-inside-avoid border border-black bg-white p-3 text-black">
      <div className="grid grid-cols-[1fr_76px] gap-3">
        <div className="min-w-0">
          <p className="text-[10px] font-semibold uppercase tracking-wide">{businessName}</p>
          <p className="mt-1 line-clamp-2 min-h-9 text-sm font-black leading-tight">{product.title}</p>
          <p className="mt-2 font-mono text-[11px] font-black">{codes.productCode}</p>
          <p className="font-mono text-[10px]">Short {codes.shortCode}</p>
          {internal && (
            <p className="mt-1 text-[10px]">
              {[currentVersion?.stage || product.status, locationName].filter(Boolean).join(" · ")}
            </p>
          )}
        </div>
        <div className="h-[76px] w-[76px]">
          <QrCodeSvg value={scanUrl} title={`Open ${product.title}`} />
        </div>
      </div>
      <div className="mt-2">
        <Code128Svg value={codes.barcodeValue} />
        <p className="mt-1 text-center font-mono text-[10px] font-black">{codes.barcodeValue}</p>
      </div>
      <p className="mt-1 truncate text-center text-[8px]">{scanPath}</p>
    </div>
  );
}
