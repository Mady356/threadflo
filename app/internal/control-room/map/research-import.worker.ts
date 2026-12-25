import { ChatImport, matchRules, type FoundChat, type ImportReport } from "@/lib/living-map/hq-research-import";

/** Reads the founder's export beside the page, so the page stays responsive. It never uses the network. */
export type ToWorker = { type: "add"; files: File[]; items: string[] } | { type: "text"; key: string };
export type FromWorker = { type: "progress"; read: number } | { type: "done"; chats: FoundChat[]; report: ImportReport } | { type: "failed"; message: string }
  | { type: "text"; key: string; text: string; removed: number };

const scope = self as unknown as { onmessage: ((event: MessageEvent<ToWorker>) => void) | null; postMessage: (message: FromWorker) => void };
let current: ChatImport | null = null, last = 0;
scope.onmessage = async ({ data }) => {
  if (data.type === "text") {
    const found = current?.text(data.key);
    scope.postMessage({ type: "text", key: data.key, text: found?.text ?? "", removed: found?.removed ?? 0 });
    return;
  }
  current = new ChatImport(matchRules(data.items), read => { if (Date.now() - last > 200) { last = Date.now(); scope.postMessage({ type: "progress", read }); } });
  try { scope.postMessage({ type: "done", ...await current.add(data.files.map(file => ({ name: file.name, blob: file }))) }); }
  catch (error) { scope.postMessage({ type: "failed", message: error instanceof Error && error.name === "ImportError" ? error.message : "The files couldn’t be read." }); }
};
