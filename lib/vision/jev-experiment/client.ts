import { randomUUID } from "node:crypto";
import { MODEL_ID, NOUL_QUESTIONS, PROMPT_VERSION, RELATIONSHIP_CRITERIA } from "./prompts";
import { isRelationship, type DesignRelationship } from "./taxonomy";

const PRICE_PER_TOKEN = 0.042 / 1_000_000;
const ENDPOINT = "https://api.typesafe.ai/v1/systemone";

export type JevJudgment = {
  promptVersion: string;
  modelRequested: string;
  modelReported: string | null;
  relationship: DesignRelationship;
  judgments: Record<string, { yes: boolean | null; probability: number | null }>;
  choiceConfidence: number | null;
  probabilities: Record<string, number> | null;
  box: { top: number; bottom: number; left: number; right: number } | null;
  boxUsed: false;
  abstained: boolean;
  latencyMs: number;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
  error: string | null;
};

export type CompareRequest = {
  left: { bytes: Buffer; format: "jpg" | "png" };
  right: { bytes: Buffer; format: "jpg" | "png" };
  requestedChange: string | null;
  businessId: string;
  authorizedExternalProcessing: boolean;
};

export class JevUnavailable extends Error {
  constructor(message: string) {
    super(message);
    this.name = "JevUnavailable";
  }
}

/** External calls happen only when the experiment switch, key, and image authorization are all present. */
export function jevCallsAllowed(authorizedExternalProcessing: boolean) {
  return process.env.THREADFLO_JEV_EXPERIMENT === "1" && Boolean(process.env.TYPESAFE_API_KEY) && authorizedExternalProcessing;
}

export async function compareImages(input: CompareRequest, options: { fetchImpl?: typeof fetch; timeoutMs?: number; spentUsd?: number; maxUsd?: number; signal?: AbortSignal } = {}): Promise<JevJudgment> {
  const started = Date.now();
  const blank = (error: string, abstained = true): JevJudgment => ({
    promptVersion: PROMPT_VERSION, modelRequested: MODEL_ID, modelReported: null, relationship: "insufficient_evidence",
    judgments: {}, choiceConfidence: null, probabilities: null, box: null, boxUsed: false, abstained,
    latencyMs: Date.now() - started, inputTokens: 0, outputTokens: 0, costUsd: 0, error,
  });
  if (!input.authorizedExternalProcessing) return blank("Image is not authorized for external processing.");
  if (process.env.THREADFLO_JEV_EXPERIMENT !== "1" || !process.env.TYPESAFE_API_KEY) return blank("Jev calls are off. Set THREADFLO_JEV_EXPERIMENT=1 and TYPESAFE_API_KEY.");
  if ((options.spentUsd ?? 0) >= (options.maxUsd ?? 1)) return blank("Experiment cost limit reached.");
  const body = buildJevRequest(input);
  const fetchImpl = options.fetchImpl ?? fetch;
  const timeout = options.timeoutMs ?? 30_000;
  let response: Response;
  try {
    response = await fetchImpl(ENDPOINT, {
      method: "POST",
      headers: { authorization: `Bearer ${process.env.TYPESAFE_API_KEY}`, "content-type": "application/json", "TypeSafe-Danger-Zone-Images": "true" },
      body: JSON.stringify(body),
      signal: options.signal ?? AbortSignal.timeout(timeout),
    });
  } catch (error) {
    return blank(error instanceof Error ? error.message : "Provider request failed.");
  }
  if (response.status === 429 || response.status >= 500) {
    const wait = Math.min(Number(response.headers.get("retry-after")) || 1, 5);
    await new Promise((resolve) => setTimeout(resolve, wait * 1000));
    try {
      response = await fetchImpl(ENDPOINT, {
        method: "POST",
        headers: { authorization: `Bearer ${process.env.TYPESAFE_API_KEY}`, "content-type": "application/json", "TypeSafe-Danger-Zone-Images": "true" },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(timeout),
      });
    } catch (error) {
      return blank(error instanceof Error ? error.message : "Provider retry failed.");
    }
  }
  if (!response.ok) return blank(`Provider returned ${response.status}.`);
  const payload = await response.json() as { model?: string; answers?: Record<string, { type?: string; noul?: number; choice?: string; confidence?: number; probabilities?: Record<string, number>; box?: { top: number; bottom: number; left: number; right: number } }>; usage?: { input_tokens?: number; output_tokens?: number } };
  return parseJevResponse(payload, Date.now() - started);
}

export function parseJevResponse(payload: { model?: string; answers?: Record<string, { type?: string; noul?: number; choice?: string; confidence?: number; probabilities?: Record<string, number>; box?: { top: number; bottom: number; left: number; right: number } }> ; usage?: { input_tokens?: number; output_tokens?: number } }, latencyMs: number): JevJudgment {
  const answers = payload.answers ?? {};
  const judgments: JevJudgment["judgments"] = {};
  for (const id of Object.keys(NOUL_QUESTIONS)) {
    const probability = answers[id]?.type === "noul" && typeof answers[id]?.noul === "number" ? answers[id].noul! : null;
    judgments[id] = { probability, yes: probability === null ? null : probability >= 0.5 };
  }
  const choice = answers.relationship?.choice;
  const confidence = typeof answers.relationship?.confidence === "number" ? answers.relationship.confidence : null;
  const enough = judgments.enough_evidence?.probability;
  const relationship: DesignRelationship = enough !== null && enough < 0.5 ? "insufficient_evidence" : isRelationship(choice) && (confidence ?? 0) >= 0.5 ? choice : "insufficient_evidence";
  const present = judgments.motif_present?.probability;
  const rawBox = answers.motif_box?.box;
  const box = present !== null && present >= 0.5 && rawBox && rawBox.left < rawBox.right && rawBox.top < rawBox.bottom ? rawBox : null;
  const inputTokens = payload.usage?.input_tokens ?? 0;
  return {
    promptVersion: PROMPT_VERSION, modelRequested: MODEL_ID, modelReported: payload.model ?? null, relationship, judgments,
    choiceConfidence: confidence, probabilities: answers.relationship?.probabilities ?? null, box, boxUsed: false, abstained: relationship === "insufficient_evidence",
    latencyMs, inputTokens, outputTokens: payload.usage?.output_tokens ?? 0, costUsd: inputTokens * PRICE_PER_TOKEN, error: null,
  };
}

/** Builds a pixel-pair request for offline freezing and transport inspection. */
export function buildJevRequest(input: CompareRequest) {
  const left = randomUUID();
  const right = randomUUID();
  return {
    model: MODEL_ID,
    state: { reference: left, candidate: right, requested_change: input.requestedChange },
    assets: {
      [left]: { type: "image", format: input.left.format, data_base64: input.left.bytes.toString("base64") },
      [right]: { type: "image", format: input.right.format, data_base64: input.right.bytes.toString("base64") },
    },
    questions: {
      ...Object.fromEntries(Object.entries(NOUL_QUESTIONS).map(([id, instructions]) => [id, { type: "noul", instructions: `${instructions} Reference is \`reference\`. Candidate is \`candidate\`.` }])),
      relationship: { type: "choice", instructions: "Which visual relationship holds between `reference` and `candidate`? This is not a product identity.", criteria: RELATIONSHIP_CRITERIA },
      motif_present: { type: "noul", instructions: "Is a distinct embroidered motif visible in `candidate`?" },
      motif_box: { type: "box", instructions: "the distinct embroidered motif in `candidate`" },
    },
  };
}
