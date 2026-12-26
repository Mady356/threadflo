import type { MasterImport, MasterKind } from "@/lib/threadflo/master-csv";
import type { Part } from "./lists";
/**
 * Sends each part through the import that More already uses: checked first, saved only when the merchant says so.
 * A part's id comes from what is in it, so choosing the same backup again carries on instead of starting over.
 */
export type Send = (part: Part & { id: string }, action: "review" | "confirm") => Promise<MasterImport>;
export type Sent = { part: Part & { id: string }; result: MasterImport };
export class CouldNotSend extends Error {}

async function idOf(entity: string, part: Part) {
  const h = [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${entity}\n${part.kind}\n${part.file}\n${part.csv}`)))].map((b) => b.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}
export const sendTo = (entity: string): Send => async (part, action) => {
  const query = new URLSearchParams({ entity, kind: part.kind, id: part.id, action, ...(action === "review" ? { file: part.file } : {}) });
  // A dropped connection is tried again: the server already knows this part, so nothing is made twice.
  for (let tries = 0; ; tries++) {
    try {
      const response = await fetch(`/api/workspace/master-imports?${query}`, { method: "POST", cache: "no-store", credentials: "include", signal: AbortSignal.timeout(45_000), ...(action === "review" ? { body: new Blob([part.csv], { type: "text/csv" }) } : {}) }), body = await response.json().catch(() => null);
      if (response.ok && body?.rows) return body as MasterImport;
      if (response.status < 500) throw new CouldNotSend(body?.error || "Threadflo could not accept this list.");
    } catch (e) { if (e instanceof CouldNotSend) throw e; }
    if (tries === 2) throw new CouldNotSend("The connection dropped. What was already saved is safe. Try again to carry on.");
    await new Promise((done) => setTimeout(done, 1000 * (tries + 1)));
  }
};
/** Threadflo looks at every row and says what it would do. Nothing is saved. */
export async function check(entity: string, parts: Part[], send: Send, on: (rows: number) => void): Promise<Sent[]> {
  const out: Sent[] = []; let done = 0;
  for (const p of parts) { const part = { ...p, id: await idOf(entity, p) }; out.push({ part, result: await send(part, "review") }); on((done += p.rows)); }
  return out;
}
const settled = (r: MasterImport) => r.confirmed && r.rows.every((x) => x.state !== "pending");
export async function bring(sent: Sent[], send: Send, on: (all: Sent[]) => void): Promise<Sent[]> {
  const all = [...sent];
  for (let i = 0; i < all.length; i++) while (!settled(all[i].result)) { all[i] = { ...all[i], result: await send(all[i].part, "confirm") }; on([...all]); }
  return all;
}
/** The import's own reasons, in the merchant's words. */
const PLAIN: Record<string, string> = {
  "An existing record shares this identity. Review it in Masters.": "Threadflo already has this name, code, phone or GSTIN with other details. That one was left as it is.",
  "Conflicting rows share an identity in this file.": "Two in Vyapar share a name, code, phone or GSTIN. Add the right one by hand.",
};
export type Tally = { kind: MasterKind; /** Not in Threadflo yet. */ fresh: number; /** Added since `checked`. */ made: number; /** There before it. */ already: number; look: { name: string; why: string }[] };
export function tally(sent: Sent[], checked: Sent[] = sent): Tally[] {
  const rows = (all: Sent[], kind: MasterKind) => all.filter((s) => s.part.kind === kind).flatMap((s) => s.result.rows), created = (r: { state: string }) => r.state === "created";
  return (["items", "customer", "supplier"] as const).map((kind) => {
    const now = rows(sent, kind), earlier = rows(checked, kind).filter(created).length;
    return { kind, fresh: now.filter((r) => r.state === "pending").length, made: now.filter(created).length - earlier, already: now.filter((r) => r.state === "exists").length + earlier, look: now.filter((r) => r.state === "correction").map((r) => ({ name: r.name || "No name", why: PLAIN[r.reason ?? ""] ?? r.reason ?? "Threadflo could not add this one." })) };
  }).filter((t) => t.fresh + t.made + t.already + t.look.length);
}
