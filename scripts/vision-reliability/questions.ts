import type { ClassificationQuestion } from "../../lib/vision/category/classification";
import {
  attributeById,
  CAP_TAXONOMY_11,
} from "../../lib/vision/category/taxonomy";

export const field = "cap.decoration.type";
const definition = attributeById(field, CAP_TAXONOMY_11)!;
export const forms = definition.permitted_values as string[];
const descriptions: Record<string, string> = {
  wordmark: "word or phrase forming one decoration",
  letter:
    "standalone letter or monogram, distinct from letters within a wordmark",
  emblem: "recognizable symbol or insignia",
  illustration: "drawn scene or object",
  photograph_print: "photographic imagery with photographic tonal detail",
  abstract: "nonrepresentational decoration",
  character: "recognizable depicted character",
  number: "standalone numeral artwork",
  badge: "visually distinct badge-like bounded design",
  other: "a visible form outside the named categories",
};
const context =
  "Look only at decorations on the most prominent cap. Ignore the background, wearer, stickers and construction. " +
  definition.classification_criteria;
function choice(
  id: string,
  instructions: string,
  criteria: Record<string, string>,
): ClassificationQuestion {
  return {
    id,
    attribute: field,
    question: {
      type: "choice",
      instructions: context + " " + instructions,
      criteria,
    },
  };
}
export const gate = choice(
  "gate",
  "Is decoration visible on the shown cap surface?",
  {
    present: "At least one decoration is visible and distinguishable.",
    absent: "The shown surface is sufficiently visible and plain.",
    unresolved: "The area is hidden, too small, or ambiguous.",
  },
);
export const channels = choice(
  "channel",
  "Which evidence channels are visible across all decorations?",
  {
    text: "One or more readable or recognizable letters or numerals, with no graphic.",
    graphic: "Graphics, with no recognizable letters or numerals.",
    mixed: "Both text and graphics, in one or more decorations.",
    unresolved: "The visible evidence does not establish either channel.",
  },
);
export const textForms = ["wordmark", "letter", "number"];
export function binary(
  variant: "constrained" | "evidence" | "verify",
  options = forms,
) {
  return options.map((form) =>
    choice(
      form,
      variant === "verify"
        ? `A first pass proposed ${form}. Independently verify this against the visible pixels. Reject plausible but unshown forms. Meaning: ${descriptions[form]}.`
        : `Is a ${descriptions[form]} independently supported? ${variant === "evidence" ? "Require distinguishing visual evidence for this exact label. Imagined, ambiguous or indistinguishable evidence must be unresolved." : "Interpret compatible labels independently. Do not count the same glyphs as both a standalone letter and a wordmark; other is reserved for distinct evidence outside the named categories."}`,
      {
        no: "Distinguishing evidence for this form is absent.",
        unresolved: "Cannot determine from visible pixels.",
        yes: "Distinguishing evidence for this form is visible.",
      },
    ),
  );
}
export const dominant = choice(
  "dominant",
  "What is the single predominant visible decoration form? If tied or unclear, choose unresolved.",
  {
    ...descriptions,
    unresolved: "No single predominant form can be determined.",
  },
);
export function accepted(
  answers: Record<string, { choice: string }>,
  allowed = forms,
) {
  return allowed.filter((form) => answers[form]?.choice === "yes");
}
