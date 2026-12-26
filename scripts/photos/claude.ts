// Reads photos with Claude, to compare it on the same photos. Used only for measuring; the app does not call it.
import type { OtherReader } from "../../lib/server/photo-reading";
import { validateSchema, type Schema } from "../../lib/vision/contracts";

/** Claude checks shape and choices, not lengths, and wants "or nothing" written as two alternatives. */
export function claudeSchema(schema: any): any {
  if (Array.isArray(schema)) return schema.map(claudeSchema);
  if (!schema || typeof schema !== "object") return schema;
  const { maxLength, maxItems, ...rest } = schema;
  if (Array.isArray(rest.type) && rest.type.includes("null")) {
    const { type, enum: values, ...other } = rest, one = type.find((t: string) => t !== "null");
    return { ...other, anyOf: [{ type: one, ...(values ? { enum: values.filter((v: unknown) => v !== null) } : {}) }, { type: "null" }] };
  }
  return Object.fromEntries(Object.entries(rest).map(([k, v]) => [k, k === "enum" || k === "required" ? v : claudeSchema(v)]));
}

export const claudeReader = (model: string): OtherReader => ({ model, ask: async (jpegs, instruction, schema: Schema) => {
  const key = process.env.ANTHROPIC_API_KEY?.trim(); if (!key) throw Error("ANTHROPIC_API_KEY is not set");
  const response = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST", signal: AbortSignal.timeout(90_000), headers: { "x-api-key": key, "anthropic-version": "2026-10-21", "content-type": "application/json" },
    body: JSON.stringify({ model, max_tokens: 8000, system: instruction, output_config: { format: { type: "json_schema", schema: claudeSchema(schema) } },
      messages: [{ role: "user", content: [...jpegs.map((b) => ({ type: "image", source: { type: "base64", media_type: "image/jpeg", data: b.toString("base64") } })), { type: "text", text: "Suggest the details for this product." }] }] }),
  });
  const body = await response.json();
  if (!response.ok) throw Error(`Claude ${response.status}: ${body?.error?.type ?? "failed"}`);
  if (body.stop_reason !== "end_turn") throw Error(`Claude stopped early: ${body.stop_reason}`);
  const answer = JSON.parse(body.content.filter((c: any) => c.type === "text").map((c: any) => c.text).join(""));
  validateSchema(answer, schema); return answer;
} });
