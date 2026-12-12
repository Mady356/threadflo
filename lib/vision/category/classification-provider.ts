import { randomUUID } from "node:crypto";
import { providerImage } from "../caps/jev";
import { prepareCaptureImage } from "@/lib/visual-decomposition/capture-image";
import { hashImage } from "@/lib/visual-decomposition/feature-cache";
import {
  CLASSIFICATION_MODEL,
  CLASSIFICATION_PREPROCESS,
  classificationKey,
  type ClassificationQuestion,
  type ClassificationAnswer,
} from "./classification";

export const CLASSIFICATION_ENDPOINT = "https://api.typesafe.ai/v1/systemone";
export const INPUT_TOKEN_PRICE_USD = 0.042 / 1_000_000;
// Pinned default per-request context; reserve its entire possible input charge before dispatch.
export const MAX_REQUEST_RESERVATION_USD = 65536 * INPUT_TOKEN_PRICE_USD;
export type ClassificationImage = {
  assetId: string;
  original: Buffer;
  sha256: string;
  authorizedForExternalProcessing: boolean;
};
export type ClassificationReceipt = {
  key: string;
  status: "intent" | "completed" | "http_error" | "unknown_dispatch";
  startedAt: string;
  finishedAt?: string;
  modelRequested: string;
  modelReported?: string | null;
  requestId?: string | null;
  httpStatus?: number;
  request: {
    endpoint: string;
    preprocessing: string;
    questions: Record<string, unknown>;
    images: { sha256: string; preparedSha256: string; bytes: number }[];
  };
  raw?: string;
  answers?: Record<string, ClassificationAnswer>;
  inputTokens?: number;
  outputTokens?: number;
  costUsd?: number;
  error?: string;
};
export interface ClassificationStore {
  get(key: string): Promise<ClassificationReceipt | null>;
  /** Atomic reservation and durable intent. Return false if another dispatch owns the key. */
  reserve(record: ClassificationReceipt): Promise<boolean>;
  put(record: ClassificationReceipt): Promise<void>;
}
export async function prepareClassificationImages(
  images: ClassificationImage[],
) {
  if (!images.length || images.length > 4)
    throw Error("classification_image_count");
  const prepared = [];
  for (const image of images) {
    if (!image.authorizedForExternalProcessing)
      throw Error("classification_external_processing_not_authorized");
    const capture = await prepareCaptureImage(image.original, image.sha256);
    prepared.push(await providerImage(capture.bytes));
  }
  return prepared;
}
/** One dispatch, no automatic paid retries. Durable intent makes ambiguous outcomes resumable for reconciliation. */
export async function requestClassification(input: {
  businessId: string;
  entityId: string;
  profileId: string;
  images: ClassificationImage[];
  questions: ClassificationQuestion[];
  store: ClassificationStore;
  key: string;
  remainingUsd: number;
  send?: typeof fetch;
  signal?: AbortSignal;
}): Promise<ClassificationReceipt> {
  if (!input.key) throw Error("TYPESAFE_API_KEY is required server-side");
  if (input.questions.length < 1 || input.questions.length > 8)
    throw Error("classification_question_batch_size");
  const prepared = await prepareClassificationImages(input.images);
  const key = classificationKey({
    ...input,
    orderedImageHashes: input.images.map((i) => i.sha256),
    preparedImageHashes: prepared.map(hashImage),
  });
  const cached = await input.store.get(key);
  if (cached) return cached;
  if (
    !Number.isFinite(input.remainingUsd) ||
    input.remainingUsd < MAX_REQUEST_RESERVATION_USD
  )
    throw Error("classification_budget_exhausted");
  const ids = prepared.map(() => randomUUID());
  const questions = Object.fromEntries(
    input.questions.map((q) => [q.id, q.question]),
  );
  const body = {
    model: CLASSIFICATION_MODEL,
    state: { photos: ids },
    assets: Object.fromEntries(
      prepared.map((b, i) => [
        ids[i],
        { type: "image", format: "jpg", data_base64: b.toString("base64") },
      ]),
    ),
    questions,
  };
  if (Buffer.byteLength(JSON.stringify(body)) > 32 * 1024 * 1024)
    throw Error("classification_body_limit");
  const record: ClassificationReceipt = {
    key,
    status: "intent",
    startedAt: new Date().toISOString(),
    modelRequested: CLASSIFICATION_MODEL,
    request: {
      endpoint: CLASSIFICATION_ENDPOINT,
      preprocessing: CLASSIFICATION_PREPROCESS,
      questions,
      images: input.images.map((i, n) => ({
        sha256: i.sha256,
        preparedSha256: hashImage(prepared[n]),
        bytes: prepared[n].length,
      })),
    },
  };
  if (!(await input.store.reserve(record)))
    return (await input.store.get(key))!;
  try {
    const response = await (input.send ?? fetch)(CLASSIFICATION_ENDPOINT, {
      method: "POST",
      headers: {
        Authorization: "Bearer " + input.key,
        "Content-Type": "application/json",
        "TypeSafe-Danger-Zone-Images": "true",
      },
      body: JSON.stringify(body),
      signal: input.signal
        ? AbortSignal.any([input.signal, AbortSignal.timeout(45_000)])
        : AbortSignal.timeout(45_000),
    });
    record.httpStatus = response.status;
    record.requestId =
      response.headers.get("x-request-id") ??
      response.headers.get("request-id") ??
      response.headers.get("x-typesafe-request-id");
    record.raw = await response.text();
    record.finishedAt = new Date().toISOString();
    if (!response.ok) {
      record.status = "http_error";
      record.error = "provider_http_" + response.status;
    } else {
      const value = JSON.parse(record.raw);
      record.modelReported = value.model ?? null;
      record.inputTokens = value.usage?.input_tokens;
      record.outputTokens = value.usage?.output_tokens;
      if (
        !Number.isSafeInteger(record.inputTokens) ||
        record.inputTokens! < 0 ||
        record.inputTokens! > 65536 ||
        !Number.isSafeInteger(record.outputTokens) ||
        record.outputTokens! < 0
      )
        throw Error("provider_usage_contract");
      record.costUsd = record.inputTokens! * INPUT_TOKEN_PRICE_USD;
      const valid =
        value.model === CLASSIFICATION_MODEL &&
        value.answers &&
        input.questions.every((q) => {
          const a = value.answers[q.id];
          return (
            a?.type === "choice" &&
            Object.hasOwn(q.question.criteria, a.choice) &&
            typeof a.confidence === "number" &&
            Number.isFinite(a.confidence) &&
            a.confidence >= 0 &&
            a.confidence <= 1
          );
        });
      if (!valid) {
        record.status = "http_error";
        record.error = "provider_answer_contract";
      } else {
        record.status = "completed";
        record.answers = value.answers;
      }
    }
  } catch {
    record.status = "unknown_dispatch";
    record.error =
      "Dispatch or response outcome is ambiguous; reconcile provider receipt before retrying.";
    record.finishedAt = new Date().toISOString();
  }
  await input.store.put(record);
  return record;
}
