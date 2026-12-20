import { createHash } from "node:crypto";
import { splitManifesto } from "./manifesto";

/** SHA-256 of a manifesto's body. The Mac computes the same value from the file in its clone (hq-mac/judge.mjs). */
export const bodyRevision = (body: string) => createHash("sha256").update(body.replace(/\r\n/g, "\n"), "utf8").digest("hex");
/** The revision of a manifesto file, or null when it has no front matter. */
export function manifestoRevision(text: string) {
  const split = splitManifesto(text);
  return split ? bodyRevision(split.body) : null;
}
