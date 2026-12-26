/** The very script shoppers get, run inside the app, so what an owner tries is what a shopper sees. */
type Body = { say?: string; chat?: string; added?: boolean };
export type ChatOptions = { into: HTMLElement; name: string; /** Where the store's own pages are. */ root?: string; shop?: string; language?: string; whatsapp?: string | null; /** What stands under the box, in place of who reads the chat. */ care?: string; send: (body: Body) => Promise<unknown>; item?: (handle: string) => Promise<unknown>; add?: (variant: number, code: string | null) => Promise<void> };
type Start = (options: ChatOptions & { keep: false }) => { remove: () => void };

export function startChat(options: ChatOptions) {
  let gone = false, chat: { remove: () => void } | undefined;
  void import("@/shopify/extensions/online-agent/assets/agent.js").then(() => {
    if (!gone) chat = (window as unknown as { threadfloAgent: Start }).threadfloAgent({ item: () => Promise.reject(Error("No store page here")), add: () => Promise.resolve(), ...options, keep: false });
  });
  return () => { gone = true; chat?.remove(); };
}
