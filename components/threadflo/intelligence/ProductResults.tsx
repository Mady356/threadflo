"use client";
import Link from "next/link";
import Image from "next/image";
import { useMemo } from "react";
import { ChevronRight, Shirt } from "lucide-react";
import { useCatalogueProfiles } from "@/lib/smart-capture/use-catalogue-profiles";
import type { ReportResult } from "@/lib/intelligence/reports";
export function ProductResults({ result }: { result: ReportResult }) {
  const ids = useMemo(
    () => Array.from(new Set(result.sources.map((r) => r.id))),
    [result.sources],
  );
  const profiles = useCatalogueProfiles(result.entityId, ids);
  return (
    <div className="in-products">
      {result.sources.map((r, i) => {
        const photo = profiles.find((p) => p.productId === r.id)?.photoUrl;
        return (
          <Link key={`${r.id}:${i}`} className="in-product-row" href={r.href}>
            <span className="in-product-photo">
              {photo ? (
                <Image
                  src={photo}
                  alt=""
                  width={54}
                  height={64}
                  unoptimized
                  loading="lazy"
                />
              ) : (
                <Shirt size={22} />
              )}
            </span>
            <span>
              <strong>{r.label}</strong>
              <small>{r.detail}</small>
              <small>
                {r.quantity} {r.unit} available
                {r.sold !== undefined ? ` · ${r.sold} ${r.unit} sold` : ""}
              </small>
              {r.ageing === "arrived_during_period" && <span className="in-chip">Newer stock</span>}
            </span>
            <ChevronRight size={18} />
          </Link>
        );
      })}
      {!result.sources.length && (
        <p>No matching products in the recorded scope.</p>
      )}
    </div>
  );
}
