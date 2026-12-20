import { atlas, frameTitles } from "./atlas";
import { designFrame } from "./atlas-index";
import { JOURNEYS, journeyParents, type Journey } from "./journeys";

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

type State = "Merged" | "Draft" | "Open" | "Closed";
export type PullRequest = { number: number; title: string; state: State; href: string; inherited: boolean };

// GitHub snapshot, 12 December 2026. A merged PR is not deployment evidence.
const reviews = {
  21: ["Partial receipts and supplier returns", "Merged"],
  23: ["Job amendments and stock recovery", "Merged"],
  41: ["Connect the More screens", "Merged"],
  44: ["Review uncertain print jobs", "Draft"],
  65: ["Pause Tally reads while offline", "Merged"],
  75: ["Open a scanned piece in Production", "Open"],
  77: ["Import items, suppliers and customers", "Draft"],
  79: ["Prepare a customer reply from product facts", "Draft"],
  84: ["Review advertising proposals", "Draft"],
  88: ["Test WhatsApp messages in the communication lab", "Draft"],
  89: ["Review stock recommendations before posting", "Draft"],
  90: ["Track order handoffs and exceptions", "Draft"],
  92: ["Reconcile bank statements and courier payments", "Draft"],
  93: ["Inspect social search results", "Draft"],
  96: ["Review external intelligence as a founder", "Draft"],
  97: ["Look up a PIN code and its district", "Draft"],
  98: ["Check overlapping courier remittances", "Draft"],
  99: ["Separate buyer signals from noise", "Draft"],
  100: ["Recover interrupted saves", "Draft"],
  101: ["Score agents on 20 owner questions", "Draft"],
  102: ["Receive stock by colourway", "Draft"],
  103: ["Faster catalogue search", "Draft"],
  104: ["Verify a cap match against reference photos", "Draft"],
  106: ["Staging walkthrough", "Draft"],
  107: ["Test storefront changes in a local preview", "Draft"],
  108: ["Verify storefront variants", "Draft"],
  109: ["Capture and compare competitor listings", "Draft"],
  110: ["Combine merchant pilot changes", "Draft"],
  111: ["Restore catalogue photos", "Merged"],
  112: ["Confirm Shopify variant mappings", "Draft"],
  114: ["Correct the supplier return date", "Draft"],
  115: ["Cap photo attribute study", "Draft"],
  117: ["Load the full purchase catalogue", "Merged"],
  119: ["Offline storefront reasoning study", "Draft"],
  124: ["Consolidate and test the pilot candidate", "Draft"],
  125: ["Answer merchant questions from records and outside evidence", "Draft"],
  126: ["Check storefront answers against their evidence", "Draft"],
  127: ["Check business dates and concurrent posting", "Draft"],
} satisfies Record<number, [string, State]>;

const direct: Record<string, (keyof typeof reviews)[]> = {
  modules: [106, 110, 124], purchase: [21, 100, 117], review: [104], receive: [21, 102], confirm: [100],
  supplierreturn: [21, 114], returnreview: [114, 127],
  production: [23, 75], jobs: [23, 75], jobreceive: [100, 127], transfers: [127],
  sales: [111, 103], sell: [111, 103, 127], checkout: [127], orders: [124], cart: [75, 103], salesrecords: [100],
  more: [77, 41], inventory: [102, 112], connections: [112], bridge: [65, 44], printing: [44], sync: [65],
  whatsapp: [88], help: [79], stock: [89], ops: [90], cash: [92, 98], ads: [84],
  storefront: [108, 107, 119, 126], invoice: [21], scanner: [75], vision: [115, 104],
  match: [104], attributes: [115],
  // The second HQ linked these, in its order. It also linked #116 and #123, which
  // changed after the saved review and so have no pinned revision here. #119 and
  // #126 stay with Storefront alone, so a follow-up to either still has one owner.
  external: [96, 109, 97, 99], competitors: [109], geography: [97], signals: [93, 99, 96], comms: [88],
  decisions: [125], reorder: [125], assortment: [125, 109], categories: [115, 104],
  datasync: [65, 100], coordination: [101], models: [115],
  tally: [65], shopify: [112],
};

export function journeyPullRequests(entry: Journey): PullRequest[] {
  // Only the canonical ancestry can provide a fallback. Related links between
  // workflows, agents and technology never import each other's PR lists.
  let source = entry.id;
  while (!direct[source] && journeyParents[source]) source = journeyParents[source];
  return (direct[source] ?? []).map(number => {
    const [title, state] = reviews[number];
    return { number, title, state, inherited: source !== entry.id,
      href: "https://github.com/Mady356/threadflo/pull/" + number };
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
