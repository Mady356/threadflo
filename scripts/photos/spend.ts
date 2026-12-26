// Counts what each provider charges while photos are read, and stops before a limit. The total is kept in the photo folder.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/** US dollars per million tokens, in and out. List prices read on 26 Dec 2026. A model that is not here is refused, so the limit always holds. */
export const PRICES: Record<string, [number, number]> = {
  "jev-1.14.0": [0.042, 0], "jev-1.16.0": [0.042, 0], "gpt-6-luna": [0.1, 0.5], "gpt-6.1-terra": [1, 5], "gpt-6.1-sol": [2, 10],
  "claude-haiku-5-5": [0.1, 0.5], "claude-sonnet-5-6": [2, 10], "claude-opus-5-6": [4, 20],
};
const PROVIDERS: Record<string, string> = { "api.openai.com": "openai", "api.anthropic.com": "anthropic", "api.typesafe.ai": "typesafe" };

export function limitSpending(folder: string, limit = Number(process.env.PHOTO_SPEND_LIMIT ?? 3)) {
  if (!(limit > 0)) throw Error("PHOTO_SPEND_LIMIT must be a number of dollars above 0.");
  const file = join(folder, "spend.json"), spent: Record<string, number> = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {}, held: Record<string, number> = {}, real = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    const who = PROVIDERS[new URL(String(url)).hostname]; if (!who) return real(url, init);
    const model = JSON.parse(String(init?.body)).model as string, price = PRICES[model]; if (!price) throw Error(`No price is known for ${model}, so it was not called.`);
    // Hold a generous amount for each call still running, so calls made side by side cannot pass the limit together.
    const most = (30_000 * price[0] + 8_000 * price[1]) / 1e6;
    if ((spent[who] ?? 0) + (held[who] ?? 0) + most > limit) throw new SpendLimit(`${who} is at its $${limit} limit`);
    held[who] = (held[who] ?? 0) + most;
    try {
      const response = await real(url, init), usage = (await response.clone().json().catch(() => null))?.usage;
      // A finished call that reports no usage is counted at the most it could cost.
      const cost = usage ? ((usage.input_tokens ?? 0) * price[0] + (usage.output_tokens ?? 0) * price[1]) / 1e6 : response.ok ? most : 0;
      spent[who] = (spent[who] ?? 0) + cost; writeFileSync(file, JSON.stringify(spent, null, 1), { mode: 0o600 });
      return response;
    } finally { held[who] -= most; }
  };
  return { spent, stop: () => { globalThis.fetch = real; } };
}
export class SpendLimit extends Error {}
