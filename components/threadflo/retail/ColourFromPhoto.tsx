"use client";
import { useState } from "react";
import type { PhotoColour } from "@/lib/threadflo/photo-colour";
import { lineOf } from "@/lib/threadflo/shop-colours";
import { ColourLine } from "./ColourLine";

/** Colours read from the item's photo, for staff to tap, and a line of colours for when none is right. Nothing is recorded until they choose, and they can always type another. */
export function ColourFromPhoto({ read, words, value, onChoose }: { read: PhotoColour; words?: string[] | null; value: string; onChoose: (colour: string) => void }) {
  const [line, setLine] = useState(false), [slid, setSlid] = useState("");
  const same = (colour: string) => colour.toLowerCase() === value.trim().toLowerCase();
  if (value.trim() && !read.colours.some(same) && !(line && slid && same(slid))) return null;
  return <div className="purchase-photo-colours" role="group" aria-label="Colour from the photo">
    <small>{line ? "Slide to the right colour, or type it above." : read.sure ? "From the photo. Tap if it is right." : read.colours.length > 1 ? "Not sure from the photo. Which is it?" : "Not sure from the photo. Is it this?"}</small>
    <div className="retail-colours">
      {read.colours.map((colour) => <button key={colour} type="button" aria-pressed={same(colour)} onClick={() => { setLine(false); onChoose(colour); }}>{colour}</button>)}
      <button type="button" aria-expanded={line} onClick={() => setLine(!line)}>Another colour</button>
    </div>
    {line ? <ColourLine line={lineOf(words)} start={read.colours[0]} value={value} onChoose={(colour) => { setSlid(colour); onChoose(colour); }} /> : null}
  </div>;
}
