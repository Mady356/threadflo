"use client";
import { useEffect, useId, useState } from "react";
import type { ExtractionPreview } from "@/lib/passport/extraction-preview";

export function ItemExtractionPreview({
  product,
  profile,
  asset,
  colour,
  onPreview,
}: {
  product: string;
  profile: string;
  asset: string;
  colour?: string | null;
  onPreview?: (asset: string) => void;
}) {
  const clipId = useId();
  const [result, setResult] = useState<{
    preview: ExtractionPreview;
    imageUrl: string;
  } | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    const query = new URLSearchParams({
      view: "preview",
      optional: "1",
      product,
      profile,
      asset,
    });
    setResult(null);
    void fetch(`/api/internal/product-analysis?${query}`, {
      signal: controller.signal,
      cache: "no-store",
    })
      .then(async (response) => (response.ok ? response.json() : null))
      .then((body) => {
        if (
          !controller.signal.aborted &&
          body?.productId === product &&
          body.profileId === profile &&
          body.assetId === asset &&
          body.preview
        ) {
          setResult(body);
          if (body.preview.swatches?.length || body.preview.crops?.length) onPreview?.(asset);
        }
      })
      .catch(() => {
        /* The original photo stays available when analysis is absent. */
      });
    return () => controller.abort();
  }, [product, profile, asset, onPreview]);
  if (!result) return null;
  const { preview, imageUrl } = result;
  if (!preview.swatches.length && !preview.crops.length) return null;
  return (
    <aside className="more-extraction" aria-label="Visual extraction">
      {preview.swatches.length > 0 && (
        <figure className="more-extraction-colour">
          <figcaption>Colour</figcaption>
          <div className="more-extraction-swatches">
            {preview.swatches.map((hex, index) => (
              <span
                key={index}
                aria-label={hex}
                title={hex}
                style={{ backgroundColor: hex }}
              />
            ))}
            {colour && <small>{colour}</small>}
          </div>
        </figure>
      )}
      {preview.crops.map(({ label, box }) => (
        <figure key={label}>
          <svg
            role="img"
            aria-label={label + " crop"}
            viewBox={[box.x, box.y, box.width, box.height].join(" ")}
            preserveAspectRatio="xMidYMid meet"
          >
            <defs>
              <clipPath id={clipId + label}>
                <rect {...box} />
              </clipPath>
            </defs>
            <image
              href={imageUrl}
              width={preview.width}
              height={preview.height}
              clipPath={`url(#${clipId}${label})`}
            />
          </svg>
          <figcaption>{label}</figcaption>
        </figure>
      ))}
    </aside>
  );
}
