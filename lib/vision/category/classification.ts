import { createHash } from "node:crypto";
import {
  CAP_TAXONOMY,
  CAP_V1,
  attributeById,
  type AttributeTaxonomy,
} from "./taxonomy";
import {
  attributeApplicability,
  guardModelOutput,
  type ViewEvidence,
} from "./protocol";

export const CLASSIFICATION_MODEL = "jev-1.14.0";
export const QUESTION_VERSION = "cap-classification-1.0.0";
export const CLASSIFICATION_PREPROCESS =
  "capture-v2.1:providerImage-jpeg94-max1568-min280-v1";
export type ChoiceQuestion = {
  type: "choice" | "box";
  instructions: string;
  criteria: Record<string, string>;
};
export type ClassificationQuestion = {
  id: string;
  attribute: string;
  option?: string;
  question: ChoiceQuestion;
};
export type ClassificationAnswer = {
  type: string;
  choice: string;
  confidence: number;
  probabilities?: Record<string, number>;
  box?: {top:number;bottom:number;left:number;right:number};
};
export type ClassifiedAttribute = {
  key: string;
  value: unknown;
  status: "proposed" | "abstained" | "unsupported" | "api_error";
  confidence: number | null;
  reason: string | null;
  knowledgeKind: string;
  ownership: string;
  rawChoices: string[];
};

const rule =
  "Use only visible details in the supplied photographs. Do not use remembered product identities. If the relevant area is hidden, too small, ambiguous or outside the frame, choose insufficient_evidence. A plain photographed area does not establish anything about unseen areas.";
const uncertain = {
  insufficient_evidence: "The visible evidence does not establish a value.",
  not_applicable:
    "The feature demonstrably does not apply to the pictured headwear.",
};
/** Frozen evaluation subset. Full taxonomy includes supplied and future experimental attributes. */
export function classificationQuestions(
  taxonomy: AttributeTaxonomy = CAP_TAXONOMY,
  imageCount = 1,
): ClassificationQuestion[] {
  if (!Number.isInteger(imageCount) || imageCount < 1 || imageCount > 4)
    throw Error("classification_image_count");
  const questions: Omit<ClassificationQuestion, "id">[] = Array.from(
    { length: imageCount },
    (_, index) => ({
      attribute: "photo.view." + index,
      question: {
        type: "choice",
        instructions:
          "What is the dominant view of the cap in photograph photos[" +
          index +
          "]? Answer for that photograph alone. " +
          rule,
        criteria: {
          front: "The front crown and front decoration face the camera.",
          side: "A side profile is dominant.",
          rear: "The rear opening or closure faces the camera.",
          top: "The crown is seen from above.",
          interior: "The inside is dominant.",
          detail: "Only a close detail is shown.",
          mixed: "Several distinct views or no single dominant view.",
          insufficient_evidence: "No usable view can be established.",
        },
      },
    }),
  );
  const singles = [
    "cap.headwear_type",
    "cap.crown.structure",
    "cap.crown.profile",
    "cap.panel_count",
    "cap.visor.shape",
    "cap.back.construction",
    "cap.colour.primary",
    "cap.decoration.presence",
    "cap.aesthetic.density",
  ];
  for (const key of singles) {
    const a = attributeById(key, taxonomy)!;
    if (!Array.isArray(a.permitted_values)) continue;
    questions.push({
      attribute: key,
      question: {
        type: "choice",
        instructions: a.name + ": " + a.definition + " " + rule,
        criteria: {
          ...Object.fromEntries(
            a.permitted_values.map((v) => [v, v.replaceAll("_", " ")]),
          ),
          ...uncertain,
        },
      },
    });
  }
  // Compatible characteristics are independent questions, never a forced exclusive winner.
  for (const [key, options] of [
    [
      "cap.closure",
      [
        "plastic_snap",
        "fabric_strap",
        "metal_buckle",
        "hook_and_loop",
        "closed_no_adjuster",
      ],
    ],
    [
      "cap.decoration.technique",
      ["flat_embroidery", "raised_embroidery", "print"],
    ],
    ["cap.finish", ["washed_look", "distressed"]],
    ["cap.style", ["dad", "trucker"]],
  ] as const) {
    const a = attributeById(key, taxonomy)!;
    for (const option of options)
      questions.push({
        attribute: key,
        option,
        question: {
          type: "choice",
          instructions:
            "Is " +
            option.replaceAll("_", " ") +
            " visibly supported? " +
            a.definition +
            " " +
            rule,
          criteria: {
            yes: "Visible details support this characteristic.",
            no: "The relevant area is visible and this characteristic is not present.",
            ...uncertain,
          },
        },
      });
  }
  return questions.map((q, i) => ({
    ...q,
    id: "q" + String(i).padStart(2, "0"),
  }));
}
export const classificationDigest = (value: unknown) =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex");
export function classificationKey(input: {
  businessId: string;
  entityId: string;
  profileId: string;
  orderedImageHashes: string[];
  preparedImageHashes: string[];
  questions: ClassificationQuestion[];
  taxonomy?: AttributeTaxonomy;
  questionVersion?: string;
}) {
  const taxonomy = input.taxonomy ?? CAP_TAXONOMY;
  return classificationDigest([
    input.businessId,
    input.entityId,
    input.profileId,
    taxonomy.id,
    taxonomy.version,
    classificationDigest(taxonomy),
    CLASSIFICATION_MODEL,
    input.questionVersion??QUESTION_VERSION,
    CLASSIFICATION_PREPROCESS,
    input.orderedImageHashes,
    input.preparedImageHashes,
    input.questions,
  ]);
}
/** Does not accept values or claim that AI-derived view labels are verified. */
export function interpretClassification(
  questions: ClassificationQuestion[],
  answers: Record<string, ClassificationAnswer>,
  views: ViewEvidence[],
  failed = false,
): ClassifiedAttribute[] {
  const apps = attributeApplicability(CAP_V1, views),
    byKey = new Map<string, ClassificationQuestion[]>();
  for (const q of questions)
    if (!q.attribute.startsWith("photo.view."))
      byKey.set(q.attribute, [...(byKey.get(q.attribute) || []), q]);
  return Array.from(byKey, ([key, qs]) => {
    const attr = attributeById(key)!;
    const base = {
      key,
      knowledgeKind: attr.knowledge_kind,
      ownership: attr.ownership,
      rawChoices: qs.map((q) => answers[q.id]?.choice ?? "missing"),
    };
    if (failed || qs.some((q) => !answers[q.id]))
      return {
        ...base,
        value: null,
        status: "api_error" as const,
        confidence: null,
        reason: "missing_or_failed_provider_judgment",
      };
    const values = qs.map((q) => answers[q.id]);
    const malformed = values.some(
      (v, i) =>
        v.type !== "choice" ||
        !Object.hasOwn(qs[i].question.criteria, v.choice) ||
        !Number.isFinite(v.confidence) ||
        v.confidence < 0 ||
        v.confidence > 1,
    );
    if (malformed)
      return {
        ...base,
        value: null,
        status: "api_error" as const,
        confidence: null,
        reason: "invalid_provider_contract",
      };
    const multi = qs[0].option !== undefined;
    const selected = multi
      ? qs.filter((q) => answers[q.id].choice === "yes").map((q) => q.option!)
      : values[0].choice;
    // Partial multi-value answers remain partial: never claim all techniques/closures were assessed.
    const uncertainChoice = values.some((v) =>
      ["insufficient_evidence", "not_applicable"].includes(v.choice),
    );
    if (
      (!multi && uncertainChoice) ||
      (multi && !(selected as string[]).length)
    )
      return {
        ...base,
        value: null,
        status: "abstained" as const,
        confidence: null,
        reason: uncertainChoice
          ? "insufficient_evidence"
          : "no_supported_value_in_tested_subset",
      };
    const result = guardModelOutput(CAP_V1, apps, {
      key,
      value: selected,
      confidence: Math.min(
        ...values
          .filter((v, i) => !multi || answers[qs[i].id].choice === "yes")
          .map((v) => v.confidence),
      ),
      citedViews: views.filter((v) => v.usable).map((v) => v.view),
      modelId: "jev",
      modelVersion: CLASSIFICATION_MODEL,
    });
    return {
      ...base,
      value: result.value,
      status: result.status,
      confidence: result.confidence,
      reason: result.reason ?? (multi ? "tested_subset_only" : null),
    };
  });
}

export function unsupportedClassificationFields() {
  const tested = new Set(classificationQuestions().map((q) => q.attribute));
  return CAP_TAXONOMY.attributes
    .filter((a) => !tested.has(a.id))
    .map((a) => ({
      key: a.id,
      status: "unsupported" as const,
      reason:
        a.knowledge_kind === "supplied"
          ? "authoritative_record_required"
          : a.id === "cap.decoration.visible_text"
            ? "Jev Choice cannot transcribe arbitrary text"
            : "not_in_frozen_question_subset",
    }));
}
