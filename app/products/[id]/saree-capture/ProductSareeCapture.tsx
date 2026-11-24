"use client";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { SareeCapture } from "@/components/vision/saree-capture/SareeCapture";
import { captureJSON } from "@/lib/smart-capture/client";
import { validatePassportData } from "@/lib/passport/contract";

type Target = { entity: string; title: string; line: string };

export default function ProductSareeCapture({ id }: { id: string }) {
  const router = useRouter();
  const [target, setTarget] = useState<Target | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let alive = true;
    void captureJSON(`/api/products/${encodeURIComponent(id)}/passport`).then(row => {
      if (!alive) return;
      const data = validatePassportData(row);
      if (!data.canEdit) setError("You can view this Passport but not add photographs to it.");
      else setTarget({ entity: data.product.entity, title: data.product.title, line: data.profileLineId || "main" });
    }).catch(cause => { if (alive) setError(cause instanceof Error ? cause.message : "The Passport could not be opened."); });
    return () => { alive = false; };
  }, [id]);
  const back = () => router.push(`/products/${encodeURIComponent(id)}/passport`);
  if (error) return <main className="gpc"><p role="alert">{error}</p><button type="button" onClick={back}>Return to Passport</button></main>;
  if (!target) return <main className="gpc"><p role="status">Opening Passport…</p></main>;
  return <SareeCapture targetType="product" draftId={id} lineId={target.line} entityId={target.entity} label={target.title} onClose={back} />;
}
