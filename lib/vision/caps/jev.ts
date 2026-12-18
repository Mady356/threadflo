import { randomUUID } from "node:crypto";
import sharp from "sharp";
import { CAP_MODEL } from "./decision";
import type { CapCandidate } from "../../smart-capture/generated/clothing-profile";

type Answer = Pick<
  CapCandidate,
  | "answer"
  | "confidence"
  | "model"
  | "input_tokens"
  | "output_tokens"
  | "http_status"
>;
export const unanswered: Answer = {
  answer: "unassessed",
  confidence: null,
  model: null,
  input_tokens: null,
  output_tokens: null,
  http_status: null,
};

const choices = {
  same_design: "The visible features support the same overall cap design.",
  different_design:
    "The visible features support different overall cap designs.",
  insufficient_visible_evidence:
    "The visible features cannot support either decision.",
};

export async function providerImage(bytes: Buffer) {
  const { data, info } = await sharp(bytes, {
    limitInputPixels: 60_000_000,
    failOn: "error",
  })
    .rotate()
    .flatten({ background: "white" })
    .toColourspace("srgb")
    .resize({
      width: 1568,
      height: 1568,
      fit: "inside",
      withoutEnlargement: true,
    })
    .jpeg({ quality: 94 })
    .toBuffer({ resolveWithObject: true });
  // Padding preserves the full frame, including small and panoramic sources.
  const horizontal = Math.max(0, 280 - info.width),
    vertical = Math.max(0, 280 - info.height);
  if (!horizontal && !vertical) return data;
  return sharp(data)
    .extend({
      left: Math.floor(horizontal / 2),
      right: Math.ceil(horizontal / 2),
      top: Math.floor(vertical / 2),
      bottom: Math.ceil(vertical / 2),
      background: "white",
    })
    .jpeg({ quality: 94 })
    .toBuffer();
}

export async function compareCaps(
  query: Buffer,
  reference: Buffer,
  key: string,
  signal: AbortSignal,
  send: typeof fetch = fetch,
): Promise<Answer> {
  const left = randomUUID(),
    right = randomUUID();
  const image = (bytes: Buffer) => ({
    type: "image",
    format: "jpg",
    data_base64: bytes.toString("base64"),
  });
  let status: number | null = null;
  try {
    const response = await send("https://api.typesafe.ai/v1/systemone", {
      method: "POST",
      signal: AbortSignal.any([signal, AbortSignal.timeout(30_000)]),
      headers: {
        Authorization: "Bearer " + key,
        "Content-Type": "application/json",
        "TypeSafe-Danger-Zone-Images": "true",
      },
      body: JSON.stringify({
        model: CAP_MODEL,
        state: { query: left, reference: right },
        assets: { [left]: image(query), [right]: image(reference) },
        questions: {
          design: {
            type: "choice",
            instructions:
              "Considering the visible cap construction and decoration, do these two photographs show the same overall cap design? Choose insufficient visible evidence if the visible features cannot support a decision.",
            criteria: choices,
          },
        },
      }),
    });
    status = response.status;
    if (!response.ok) throw Error("Provider request failed");
    const receipt = await response.json(),
      result = receipt?.answers?.design;
    const tokens = (n: unknown) =>
      typeof n === "number" && Number.isSafeInteger(n) && n >= 0 ? n : null;
    const metadata = {
      model:
        typeof receipt?.model === "string"
          ? receipt.model.slice(0, 160) || null
          : null,
      http_status: status,
      input_tokens: tokens(receipt?.usage?.input_tokens),
      output_tokens: tokens(receipt?.usage?.output_tokens),
    };
    if (
      receipt?.model !== CAP_MODEL ||
      result?.type !== "choice" ||
      !Object.hasOwn(choices, result.choice) ||
      typeof result.confidence !== "number" ||
      !Number.isFinite(result.confidence) ||
      result.confidence < 0 ||
      result.confidence > 1
    ) {
      return { ...unanswered, ...metadata, answer: "provider_error" };
    }
    return {
      ...metadata,
      answer: result.choice,
      confidence: result.confidence,
    };
  } catch {
    signal.throwIfAborted();
    return { ...unanswered, answer: "provider_error", http_status: status };
  }
}
