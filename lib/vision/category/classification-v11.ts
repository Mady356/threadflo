import { CAP_TAXONOMY_11, type TaxonomyAttribute } from "./taxonomy";
import type {
  ClassifiedAttribute,
  ClassificationAnswer,
  ClassificationQuestion,
} from "./classification";
export const QUESTION_VERSION_11 =
  "cap-classification-1.1.0-feature-visibility";
const evidence =
  "Use only pixels of the most prominent cap in the supplied photos. Multiple photos depict the same cap or a derived close crop; a crop does not reveal a hidden surface. Ignore people, background text and other products. Do not infer brands, catalogue identity, fibre, fit or other commercial facts. Do not complete missing text from memory.";
export const enumAttributes11 = () =>
  CAP_TAXONOMY_11.attributes.filter(
    (a) =>
      a.knowledge_kind !== "supplied" &&
      a.knowledge_kind !== "calculated" &&
      Array.isArray(a.permitted_values),
  );
/** Explicit feature visibility replaces the v1 dominant-view gate. Values remain review proposals. */
export function classificationQuestions11(): ClassificationQuestion[] {
  const qs: Omit<ClassificationQuestion, "id">[] = [];
  for (const a of enumAttributes11()) {
    const context = `${a.name}. ${a.definition} ${a.classification_criteria} ${evidence}`;
    qs.push({
      attribute: a.id,
      option: "__visibility",
      question: {
        type: "choice",
        instructions: `Can this specific feature be judged in the supplied photos? ${context}`,
        criteria: {
          visible:
            "The feature is sufficiently exposed and resolved to support a value.",
          hidden: "A required surface is not shown or is obscured.",
          too_small: "The area is shown but too small or blurred to resolve.",
          ambiguous: "Usable pixels do not distinguish permitted values.",
          not_applicable: "The feature demonstrably does not apply.",
        },
      },
    });
    const values = a.permitted_values as string[];
    if (a.selection === "single")
      qs.push({
        attribute: a.id,
        question: {
          type: "choice",
          instructions: `Which value is visibly supported? ${context}`,
          criteria: {
            ...Object.fromEntries(
              values.map((v) => [v, v.replaceAll("_", " ")]),
            ),
            insufficient_evidence:
              "The visible pixels cannot establish a permitted value.",
            not_applicable: "The feature demonstrably does not apply.",
          },
        },
      });
    else
      for (const value of values)
        qs.push({
          attribute: a.id,
          option: value,
          question: {
            type: "choice",
            instructions: `Is ${value.replaceAll("_", " ")} visibly supported for this feature? Compatible values may coexist. ${context}`,
            criteria: {
              yes: "Visible details support this characteristic.",
              no: "The relevant area is visible and does not support this characteristic.",
              insufficient_evidence:
                "This characteristic cannot be determined from the visible evidence.",
              not_applicable: "The feature demonstrably does not apply.",
            },
          },
        });
  }
  return qs.map((q, i) => ({ ...q, id: "v11_" + String(i).padStart(3, "0") }));
}
export function interpretClassification11(
  qs: ClassificationQuestion[],
  answers: Record<string, ClassificationAnswer>,
): ClassifiedAttribute[] {
  return enumAttributes11().map((a) => {
    const selected = qs.filter((q) => q.attribute === a.id),
      base = {
        key: a.id,
        knowledgeKind: a.knowledge_kind,
        ownership: a.ownership,
        rawChoices: selected.map((q) => answers[q.id]?.choice ?? "missing"),
      };
    if (!selected.length || selected.some((q) => !answers[q.id]))
      return {
        ...base,
        status: "api_error",
        value: null,
        confidence: null,
        reason: "missing_or_failed_provider_judgment",
      };
    if (
      selected.some(
        (q) => !Object.hasOwn(q.question.criteria, answers[q.id].choice),
      )
    )
      return {
        ...base,
        status: "api_error",
        value: null,
        confidence: null,
        reason: "invalid_provider_choice",
      };
    const visibilityQuestion = selected.find(
      (q) => q.option === "__visibility",
    );
    const valueQuestions = selected.filter((q) => q.option !== "__visibility");
    if (!visibilityQuestion || !valueQuestions.length)
      return {
        ...base,
        status: "api_error",
        value: null,
        confidence: null,
        reason: "incomplete_question_contract",
      };
    const visibility = answers[visibilityQuestion.id];
    if (visibility.choice !== "visible")
      return {
        ...base,
        status: "abstained",
        value: null,
        confidence: visibility.confidence,
        reason: visibility.choice,
      };
    let value: unknown =
      a.selection === "single"
        ? answers[valueQuestions[0].id].choice
        : valueQuestions
            .filter((q) => answers[q.id].choice === "yes")
            .map((q) => q.option!);
    if (
      (typeof value === "string" &&
        ["insufficient_evidence", "not_applicable"].includes(value)) ||
      (Array.isArray(value) && !value.length)
    )
      return {
        ...base,
        status: "abstained",
        value: null,
        confidence: null,
        reason: "no_supported_value",
      };
    // Keep generic embroidery only if neither more-specific subtype is supported; raw yes/no answers retained.
    if (
      a.id === "cap.decoration.technique" &&
      Array.isArray(value) &&
      value.some((x) =>
        ["flat_embroidery", "raised_embroidery", "embroidered_patch"].includes(
          x,
        ),
      )
    )
      value = value.filter((x) => x !== "embroidery_unspecified");
    return {
      ...base,
      status: "proposed",
      value,
      confidence: Math.min(...selected.map((q) => answers[q.id].confidence)),
      reason: "visible_feature; independent review required",
    };
  });
}
