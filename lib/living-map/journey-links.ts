import { atlas, frameTitles } from "./atlas";
import { designFrame } from "./atlas-index";
import { JOURNEYS, journeyParents, type Journey } from "./journeys";
import { pullRequests, type PullNumber, type PullRecord, type PullState } from "./pull-requests";

type Frame = { id: string; label: string; title: string; href: string };

// Order the first three previews around the task. Keep the frame IDs in the
// journey registry so a replacement updates both the map and the inspector.
const highlights: Record<string, string[]> = {
  purchase: ["newpurchase", "supplierreturn"],
  newpurchase: ["review", "receive", "confirm"],
  production: ["productionorders", "jobreceive", "transfers"],
  sales: ["orders", "exchanges", "cart"],
  more: ["masters", "inventory", "connections"],
  bridge: ["printing", "sync"],
};
const labels: Record<string, string> = {
  purchase: "Purchase home", newpurchase: "Scan invoice", capture: "Scan invoice",
  receive: "Partial receipt", supplierreturn: "Return goods", production: "Jobs home",
  productionorders: "Orders", sales: "Sell", orders: "Sales orders", exchanges: "Returns",
  more: "More home", inventory: "Stock", bridge: "Print queue", sync: "ERP sync",
};

const appFile = "https://embed.figma.com/proto/ecM1Kq4dgHe4s4uuesqtK7/Threadflo", proto = (frame: string) => "node-id=" + frame + "&starting-point-node-id=" + frame;
const isFrame = (frame: string) => /^\d+-\d+$/.test(frame);
/**
 * The approved design as a prototype a founder can click through, starting at one frame, for an <iframe>. Figma shows
 * it only to someone signed in to Figma who can open the file. Null for anything that is not a frame id.
 * With HQ's Figma client id, Figma also tells the page which screen is showing (`design-screens.ts`).
 */
export const prototypeEmbed = (frame: string, client: string | null = null) => isFrame(frame) ? appFile + "?embed-host=threadflo-hq&" + proto(frame)
  + "&footer=false&viewport-controls=false&device-frame=false&scaling=scale-down&content-scaling=fixed" + (client ? "&client-id=" + client : "") : null;
/**
 * The client id of HQ's app at Figma, from NEXT_PUBLIC_THREADFLO_HQ_FIGMA_CLIENT_ID. It is not a secret: Figma sends
 * screen changes only to the origins a founder listed for that app. Null when unset or not in the shape of one.
 */
export const figmaClient = (value: string | undefined = process.env.NEXT_PUBLIC_THREADFLO_HQ_FIGMA_CLIENT_ID) =>
  value && /^[A-Za-z0-9_-]{8,64}$/.test(value) ? value : null;
/** The same prototype in Figma itself, in a new tab. */
export const prototypeOpen = (frame: string) => isFrame(frame) ? appFile.replace("embed.figma.com", "www.figma.com") + "?" + proto(frame) + "&scaling=scale-down" : null;

// Some architecture and scanner frames have a canonical Figma link only.
export function hasJourneyPreview(id: string) {
  return /^\d+-\d+$/.test(id) && Object.hasOwn(frameTitles, id.replace("-", ":"));
}

export function journeyFrames(entry: Journey, visible: ReadonlySet<string>): Frame[] {
  if (!entry.componentId || !visible.has(entry.componentId)) return [];
  const frames = new Map<string, Frame>();
  function add(node: string, caption?: string) {
    const id = node.replace(":", "-");
    if (!id || frames.has(id)) return;
    const title = frameTitles[id.replace("-", ":")] || caption || id;
    const label = caption || title.split(" · ").at(-1)!.replace(/^./, c => c.toUpperCase());
    frames.set(id, { id, title, label, href: designFrame(id) });
  }
  add(entry.frame, labels[entry.id] || entry.name);
  // Never borrow a merchant screen for an agent or technology merely because
  // it links to a workflow. The product root can preview its visible modules.
  const children = highlights[entry.id] ?? entry.kids.filter(key => journeyParents[key] === entry.id);
  for (const key of children) {
    const child = JOURNEYS[key];
    if (visible.has(child.componentId)) add(child.frame, labels[key] || child.name);
  }
  const record = atlas[entry.componentId];
  // The legacy product and Vision entries describe broader parts of the app.
  // Their More and invoice examples are not exact designs for these journeys.
  if (entry.id !== "modules" && entry.id !== "vision") {
    for (const node of record.frames) {
      const owners = Object.values(JOURNEYS).filter(j => j.frame === node.replace(":", "-"));
      if (!owners.length || owners.some(j => visible.has(j.componentId))) add(node);
    }
  }
  // Architecture references live in the separate founder Figma document.
  for (const { href, label } of record.sources) {
    if (!href.startsWith("https://www.figma.com/design/")) continue;
    const id = new URL(href).searchParams.get("node-id")?.replace(":", "-");
    if (id && !frames.has(id)) frames.set(id, { id, title: label, label, href });
  }
  return [...frames.values()];
}

export type PullRequest = { number: number; title: string; state: PullState; href: string; inherited: boolean; absorbedBy?: number };

// Curated links, per journey. States come from the 21 December 2026 snapshot in
// pull-requests.ts. A merged or absorbed PR is not deployment evidence.
const direct: Record<string, PullNumber[]> = {
  modules: [106, 110, 124, 136], purchase: [21, 100, 117, 136], review: [104], receive: [21, 102], confirm: [100],
  capture: [4], supplierreturn: [21, 114], returnreview: [114, 127],
  production: [23, 75, 136], jobs: [23, 75], jobreceive: [100, 127], transfers: [127],
  sales: [111, 103, 136], sell: [111, 103, 127], checkout: [127], orders: [124], cart: [75, 103], salesrecords: [100],
  more: [77, 41, 136], inventory: [102, 112], connections: [112, 160], bridge: [65, 44, 136], printing: [44], sync: [65],
  whatsapp: [88], help: [79, 144], stock: [89, 85, 87, 137, 148], ops: [90, 137, 148, 158], cash: [92, 91, 98, 137, 148, 158],
  ads: [84, 81, 83],
  storefront: [108, 107, 119, 126, 120, 128, 129], invoice: [21], scanner: [75], vision: [115, 104, 150],
  match: [104, 150], attributes: [115],
  // The second HQ linked these, in its order. #119 and #126 stay with Storefront
  // alone, so a follow-up to either still has one owner.
  external: [96, 109, 97, 99], competitors: [109, 151], geography: [97], signals: [93, 99, 96], comms: [88],
  decisions: [125], reorder: [125], assortment: [125, 109], categories: [115, 104],
  datasync: [65, 100, 123], coordination: [101, 116], models: [115, 150],
  tally: [65, 6, 7, 8, 10, 51, 160], shopify: [112, 160], razorpay: [160], zoho: [160], metaads: [160],
  intelligence: [136],
  // Added on 21 December 2026.
  passport: [136], tax: [13], smartcapture: [2, 19], channelsync: [112, 123], offline: [162, 64],
  founderhq: [139, 140, 161, 11, 66, 133], stacklibrarian: [145, 161], releasesteward: [145, 161],
  evalsteward: [146, 161], triage: [146, 161], handoff: [147], brainkeeper: [147], agentnetwork: [159],
  listing: [152], gst: [155], festive: [154], karigar: [154], wholesale: [153], buyers: [153],
  returnsinsight: [156], costing: [156], onboarding: [157], connectionhealth: [142], booksposting: [142],
  exportformat: [143], mappinglinking: [143],
};

export function journeyPullRequests(entry: Journey): PullRequest[] {
  // Only the canonical ancestry can provide a fallback. Related links between
  // workflows, agents and technology never import each other's PR lists.
  let source = entry.id;
  while (!direct[source] && journeyParents[source]) source = journeyParents[source];
  return (direct[source] ?? []).map(number => {
    const { title, state, absorbedBy } = pullRequests[number] as PullRecord;
    return { number, title, state, inherited: source !== entry.id,
      href: "https://github.com/Mady356/threadflo/pull/" + number, ...(absorbedBy ? { absorbedBy } : {}) };
  });
}

const checks: Record<string, string> = {
  purchase: "Receive 28 of 30 pieces. Do two stay pending?",
  production: "Does a partial receipt leave the right quantity with the worker?",
  sales: "Test one order with ready stock and job work.",
  more: "Trace one invoice to its supplier and stock entries.",
  bridge: "Pair a desktop and verify one print and one sync.",
};

export function nextCheck(entry: Journey): string {
  return checks[entry.id] ?? entry.check;
}
