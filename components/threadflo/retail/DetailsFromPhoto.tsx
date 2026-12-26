"use client";
import { useState } from "react";
import { lineOf } from "@/lib/threadflo/shop-colours";
import { includes, sameWord, slideTo, toggle, toggleWork, WORK } from "@/lib/threadflo/photo-details";
import { ColourLine } from "./ColourLine";

const TAP = "From the photo. Tap all that are right.";
type Props = { guesses: string[]; value: string; onChange: (text: string) => void };

/** Kinds of work the photo suggests, under the Work field. More than one can be right. Nothing is recorded until staff tap or type. */
export function WorkFromPhoto({ guesses, value, onChange }: Props) {
  const [all, setAll] = useState(false);
  if (!guesses.length) return null;
  const rest = WORK.filter((kind) => !guesses.includes(kind));
  const choice = (kind: string) => <button key={kind} type="button" aria-pressed={includes(value, kind)} onClick={() => onChange(toggleWork(value, kind))}>{kind}</button>;
  return <div className="purchase-photo-colours" role="group" aria-label="Work from the photo">
    <small>{all ? "Tap all that are right, or type it above." : TAP}</small>
    <div className="retail-colours">
      {guesses.map(choice)}
      {all ? null : rest.filter((kind) => includes(value, kind)).map(choice)}
      <button type="button" aria-expanded={all} onClick={() => setAll(!all)}>Other</button>
      {all ? rest.map(choice) : null}
    </div>
  </div>;
}

/** Colours the photo suggests besides the main one, under the Other colours field. "Another colour" opens the colour line, which adds one colour each time it is opened. */
export function OtherColoursFromPhoto({ guesses, words, value, onChange }: Props & { words?: string[] | null }) {
  const [line, setLine] = useState(false), [added, setAdded] = useState(""), stops = lineOf(words);
  const chosen = stops.map((colour) => colour.value).filter((colour) => includes(value, colour) && !guesses.includes(colour));
  if (!guesses.length) return null;
  return <div className="purchase-photo-colours" role="group" aria-label="Other colours from the photo">
    <small>{line ? "Slide to add a colour, or type it above." : TAP}</small>
    <div className="retail-colours">
      {[...guesses, ...chosen].map((colour) => <button key={colour} type="button" aria-pressed={includes(value, colour)}
        onClick={() => { if (sameWord(colour, added)) setAdded(""); onChange(toggle(value, colour)); }}>{colour}</button>)}
      <button type="button" aria-expanded={line} onClick={() => { setLine(!line); setAdded(""); }}>Another colour</button>
    </div>
    {line ? <ColourLine line={stops} start={guesses[0]} value={added} onChoose={(colour) => { const next = slideTo(value, added, colour); setAdded(next.last); onChange(next.text); }} /> : null}
  </div>;
}
