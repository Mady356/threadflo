"use client";
import { useEffect, useState, type RefObject } from "react";
import { previewRect, type Quad } from "@/lib/smart-capture/scanner";

/** Detected page edges drawn over the pixels the video actually shows (object-fit aware).
 * Nothing renders without a real detection; it never intercepts touches. */
export function ScanOutline({ video, quad }: { video: RefObject<HTMLVideoElement | null>; quad: Quad | null }) {
  const [box, setBox] = useState<{ left: number; top: number; width: number; height: number } | null>(null);
  useEffect(() => {
    const v = video.current;
    if (!v) return;
    const update = () => {
      const rect = previewRect(v.clientWidth, v.clientHeight, v.videoWidth, v.videoHeight, getComputedStyle(v).objectFit);
      setBox({ ...rect, left: rect.left + v.offsetLeft, top: rect.top + v.offsetTop });
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(v);
    v.addEventListener("resize", update);
    v.addEventListener("loadedmetadata", update);
    return () => {
      observer.disconnect();
      v.removeEventListener("resize", update);
      v.removeEventListener("loadedmetadata", update);
    };
  }, [video]);
  if (!quad || !box) return null;
  return (
    <svg className="pe-scan-outline" aria-label="Detected page edges" viewBox="0 0 1 1" preserveAspectRatio="none" style={box}>
      <polygon points={quad.map((p) => `${p.x},${p.y}`).join(" ")} />
    </svg>
  );
}
