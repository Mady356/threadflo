"use client";
import { useRef, useState } from "react";
/** Staff picks garment pixels explicitly; never present a background palette as garment colour. */
export function PhotoShadePicker({
  src,
  value,
  onChange,
  disabled,
}: {
  src: string;
  value?: string;
  onChange: (hex: string) => void;
  disabled: boolean;
}) {
  const img = useRef<HTMLImageElement>(null),
    [shades, setShades] = useState<string[]>([]),
    [error, setError] = useState("");
  function sample(x: number, y: number) {
    const image = img.current;
    if (!image?.naturalWidth) return;
    try {
      const canvas = document.createElement("canvas");
      canvas.width = 160;
      canvas.height = Math.max(
        1,
        Math.round((160 * image.naturalHeight) / image.naturalWidth),
      );
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
      const colours = [-4, -2, 0, 2, 4].map((dx) => {
        const pixel = ctx.getImageData(
          Math.max(0, Math.min(159, Math.round(x * 160) + dx)),
          Math.max(
            0,
            Math.min(canvas.height - 1, Math.round(y * canvas.height)),
          ),
          1,
          1,
        ).data;
        return (
          "#" +
          Array.from(pixel.slice(0, 3))
            .map((c) => c.toString(16).padStart(2, "0"))
            .join("")
        );
      });
      setShades(Array.from(new Set(colours)));
      setError("");
    } catch {
      setError(
        "Cannot sample this photo. You can still choose a colour family.",
      );
    }
  }
  return (
    <div className="pp-shade-picker">
      <button
        className="pp-sample-image"
        disabled={disabled}
        aria-label="Sample garment colour from photo"
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          sample(
            (e.clientX - r.left) / r.width,
            (e.clientY - r.top) / r.height,
          );
        }}
      >
        <img
          ref={img}
          src={src}
          alt="Original photograph — tap a garment area to sample its colour"
        />
      </button>
      <p className="pp-caption">
        Tap a garment area, avoiding skin and background. Sampled photo
        colour—not calibrated fabric colour.
      </p>
      <div className="pp-shade-strip">
        {shades.map((hex) => (
          <button
            key={hex}
            disabled={disabled}
            aria-label={`Choose sampled shade ${hex}`}
            aria-pressed={hex === value}
            style={{ background: hex }}
            onClick={() => onChange(hex)}
          />
        ))}
      </div>
      {value ? <p>Selected shade: {value}</p> : null}
      {error ? <p role="status">{error}</p> : null}
    </div>
  );
}
