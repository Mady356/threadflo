"use client";

import { useEffect, useState } from "react";
import { relativeTime } from "@/lib/living-map/hq-work";

/** A time in the reader's own time zone. The server only knows UTC, so it says so until the page has loaded. */
export function When({ at, style = "time" }: { at: string; style?: "time" | "day" | "ago" }) {
  const [here, setHere] = useState(false);
  useEffect(() => setHere(true), []);
  const zone = here ? {} : { timeZone: "UTC" };
  const date = new Date(at);
  const day = date.toLocaleDateString("en-GB", { day: "numeric", month: "short", ...zone });
  const text = style === "day" ? day
    : style === "ago" && here ? relativeTime(at)
      : day + ", " + date.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", ...zone }) + (here ? "" : " UTC");
  return <time dateTime={at}>{text}</time>;
}
