"use client";
import { useEffect, useState } from "react";
import { captureJSON } from "@/lib/smart-capture/client";
import type { PhotoColour } from "@/lib/threadflo/photo-colour";
import { ColourLine } from "./ColourLine";

/** Colours read from the item's photo, for staff to tap, and a line of colours for when none is right. Nothing is recorded until they choose, and they can always type another. */
export function ColourFromPhoto({ entity, photo, value, onChoose }: { entity: string; photo: string; value: string; onChoose: (colour: string) => void }) {
  const [read, setRead] = useState<PhotoColour | null>(null);
  const [line, setLine] = useState(false), [slid, setSlid] = useState("");
  useEffect(() => {
    let live = true, tries = 0, timer: ReturnType<typeof setTimeout>; setRead(null); setLine(false); setSlid("");
    const look = async () => {
      const found = await captureJSON(`/api/colour-inventory?${new URLSearchParams({ entity, photo })}`).then((r) => (r as { suggestion?: PhotoColour | null }).suggestion ?? null).catch(() => null);
      if (!live) return;
      // Reading usually takes a few seconds. Stop asking after a minute: staff can type the colour without it.
      if (found) setRead(found); else if (++tries < 15) timer = setTimeout(() => void look(), 4000);
    };
    void look();
    return () => { live = false; clearTimeout(timer); };
  }, [entity, photo]);
  const same = (colour: string) => colour.toLowerCase() === value.trim().toLowerCase();
  if (!read || (value.trim() && !read.colours.some(same) && !(line && slid && same(slid)))) return null;
  return <div className="purchase-photo-colours" role="group" aria-label="Colour from the photo">
    <small>{line ? "Slide to the right colour, or type it above." : read.sure ? "From the photo. Tap if it is right." : read.colours.length > 1 ? "Not sure from the photo. Which is it?" : "Not sure from the photo. Is it this?"}</small>
    <div className="retail-colours">
      {read.colours.map((colour) => <button key={colour} type="button" aria-pressed={same(colour)} onClick={() => { setLine(false); onChoose(colour); }}>{colour}</button>)}
      <button type="button" aria-expanded={line} onClick={() => setLine(!line)}>Another colour</button>
    </div>
    {line ? <ColourLine start={read.colours[0]} value={value} onChoose={(colour) => { setSlid(colour); onChoose(colour); }} /> : null}
  </div>;
}
