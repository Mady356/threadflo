"use client";
import { useEffect, useState } from "react";
import { captureJSON } from "@/lib/smart-capture/client";
import type { PhotoColour } from "@/lib/threadflo/photo-colour";
import type { PhotoDetails } from "@/lib/threadflo/photo-details";

/** `words` are the shop's own colour words, once it has enough of them. */
export type PhotoReading = { suggestion: PhotoColour | null; details: PhotoDetails | null; words?: string[] | null };

/** What the item's photo suggests, once it has been read, or null. Reading usually takes a few seconds. It stops asking after a minute: staff can fill everything in without it. */
export function usePhotoReading(entity: string, photo: string): PhotoReading | null {
  const [read, setRead] = useState<{ photo: string; reading: PhotoReading } | null>(null);
  useEffect(() => {
    if (!photo) return;
    let live = true, tries = 0, timer: ReturnType<typeof setTimeout>;
    const look = async () => {
      const reading = await captureJSON(`/api/colour-inventory?${new URLSearchParams({ entity, photo })}`).then((r) => r as PhotoReading).catch(() => null);
      if (!live) return;
      if (reading?.suggestion || reading?.details?.work.length || reading?.details?.otherColours.length) setRead({ photo, reading });
      else if (++tries < 15) timer = setTimeout(() => void look(), 4000);
    };
    void look();
    return () => { live = false; clearTimeout(timer); };
  }, [entity, photo]);
  return read?.photo === photo ? read.reading : null;
}
