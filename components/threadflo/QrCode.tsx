"use client";
import { useMemo } from "react";
import { qrPath } from "@/lib/onboarding/qr";

export default function QrCode({ value, label }: { value: string; label: string }) {
  const code = useMemo(() => qrPath(value), [value]);
  return <div className="tf-team-qr"><svg role="img" aria-label={label} viewBox={`0 0 ${code.size} ${code.size}`} shapeRendering="crispEdges"><path d={code.path} fill="#1a1a2e" /></svg></div>;
}
