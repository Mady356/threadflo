/** The AI behind the online agent: OpenAI's Responses API, the provider the app already reads bills with, on a key of its own. */
import { reasoningFor, usableModel } from "@/lib/server/ai-model";
import { MOST } from "./rules";
import type { Model } from "./talk";

/** Dollars for a million tokens: read (at the dearer price for text also put in the cache), read from cache, written. https://developers.openai.com/api/docs/pricing, 24 December 2026. */
const PRICES: Record<string, [number, number, number]> = { "gpt-6-luna": [0.125, 0.01, 0.5], "gpt-6.1-terra": [1.25, 0.05, 5] };
/** Small and quick on purpose: a chat has to cost a fraction of the fee one kept order brings. */
export const DEFAULT_AGENT_MODEL = "gpt-6-luna";
export const agentModel = () => usableModel(process.env.THREADFLO_ONLINE_AGENT_MODEL) || DEFAULT_AGENT_MODEL;
/** Millionths of a dollar, rounded up. A model with no listed price counts as the dearest one, so the daily limit still holds. */
export function costOf(model: string, usage: { input_tokens?: number; output_tokens?: number; input_tokens_details?: { cached_tokens?: number } } | undefined) {
  if (!usage) return MOST.unknown;
  const [read, cached, written] = PRICES[model] ?? [5, 5, 30], all = usage.input_tokens ?? 0, hit = Math.min(all, usage.input_tokens_details?.cached_tokens ?? 0);
  return Math.ceil((all - hit) * read + hit * cached + (usage.output_tokens ?? 0) * written);
}
export class AgentDown extends Error {}
type Item = { type?: string; call_id?: string; name?: string; arguments?: string; content?: { type?: string; text?: string }[] };

/** `label` groups one shop's calls, so the unchanging part of the instructions is read from cache. It is not an id of a shopper. */
export function openaiModel({ key, model = agentModel(), label, most = 900, http = fetch }: { key: string; model?: string; label: string; /** The longest answer, in tokens. */ most?: number; http?: typeof fetch }): Model {
  return async ({ system, input, tools, only }, signal) => {
    let payload: { status?: string; output?: Item[]; usage?: Parameters<typeof costOf>[1] };
    try {
      const response = await http("https://api.openai.com/v1/responses", {
        method: "POST", signal: AbortSignal.any([AbortSignal.timeout(20_000), ...(signal ? [signal] : [])]), headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
        body: JSON.stringify({ model, store: false, instructions: system, input, tools: tools.map((t) => ({ type: "function", strict: true, ...t })), tool_choice: only ? { type: "function", name: only } : "required", max_output_tokens: most, prompt_cache_key: label, ...reasoningFor(model, "none") }),
      });
      if (!response.ok) throw new AgentDown(`The AI provider answered ${response.status}`);
      payload = await response.json();
    } catch (e) { throw e instanceof AgentDown ? e : new AgentDown("The AI provider could not be reached"); }
    const output = payload.output ?? [], words = output.filter((i) => i.type === "message").flatMap((i) => i.content ?? []).filter((c) => c.type === "output_text").map((c) => c.text ?? "").join(" ");
    const calls = output.filter((i) => i.type === "function_call" && i.call_id && i.name).map((i) => { let args: Record<string, unknown> = {}; try { args = Object(JSON.parse(i.arguments || "{}")); } catch { /* cut short: treated as empty */ } return { id: i.call_id!, name: i.name!, args }; });
    // Nothing is kept at the provider (store: false), so what goes back on the next step is written out in full, without its ids.
    return { calls, words, cost: costOf(model, payload.usage), raw: [...(words ? [{ role: "assistant", content: words }] : []), ...calls.map((c) => ({ type: "function_call", call_id: c.id, name: c.name, arguments: JSON.stringify(c.args) }))] };
  };
}
