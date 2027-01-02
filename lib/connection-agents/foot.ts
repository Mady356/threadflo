/**
 * What stands at the foot of a screen: at most one main button, and Done. Everything else a person could open from there is a
 * row under "More", the last thing on the page. Pure: the online order screen and the agents' own pages both go by it.
 */
import type { AgentLine, View, ViewAction } from "./lines";
import { agentInfo, urgency } from "./registry";

export type FootLink = { label: string; href: string; external?: boolean };
export type Foot<T> = { main: T | null; more: T[] };

/** The most urgent agent first, then by the agents' own numbers. */
export const mostUrgentFirst = (a: { agent: string }, b: { agent: string }) => urgency(a.agent) - urgency(b.agent) || (agentInfo(a.agent)?.number ?? 0) - (agentInfo(b.agent)?.number ?? 0);

/** An online order. The main button is the most urgent thing an agent asks for; with nothing asked it is "Open in Shopify", as it always was. */
export function orderFoot(lines: AgentLine[], shopifyUrl: string | null): Foot<FootLink> {
  const asked = lines.flatMap(line => line.kind === "action" ? [line] : []).sort(mostUrgentFirst).map(({ label, href, external }): FootLink => ({ label, href, ...(external && { external }) }));
  const [main = null, ...more] = [...asked, ...(shopifyUrl ? [{ label: "Open in Shopify", href: shopifyUrl, external: true }] : [])];
  return { main, more };
}
/** One of an agent's own pages: its first action is the main button. */
export function viewFoot(view: Pick<View, "actions" | "more"> | null): Foot<ViewAction> {
  const [main = null, ...rest] = view?.actions ?? [];
  return { main, more: [...rest, ...(view?.more ?? [])] };
}
