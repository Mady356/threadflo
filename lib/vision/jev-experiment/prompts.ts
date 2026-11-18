/** Versioned questions. Probabilities are uncalibrated for garment matching. */
export const PROMPT_VERSION = "jev-design-match-prompts-v2";
export const MODEL_ID = "jev-1.14.0";

export const NOUL_QUESTIONS = {
  same_category: "Do both photographs show the same garment category?",
  motifs_match: "Do the visible motifs match?",
  embroidery_placement: "Is the embroidery placement consistent?",
  neckline: "Is the neckline shape consistent?",
  sleeves: "Are the sleeve length and shape consistent?",
  colours_different: "Are the colours materially different?",
  requested_modification_visible: "Does the finished garment show the specifically requested modification described in `requested_change`?",
  enough_evidence: "Is there enough visual evidence in these two photographs to establish the comparison?",
} as const;

export const RELATIONSHIP_CRITERIA = {
  exact_visual_design: "The same visible design and colourway, even if the photograph angle, lighting, or styling differs.",
  same_design_different_colourway: "The underlying visual design matches, but the colours differ.",
  bespoke_derivative: "A reference design with an intentional visible modification, such as neckline, sleeve, or embroidery placement.",
  different_design: "The garments should not be considered the same design.",
  insufficient_evidence: "The photographs cannot establish the relationship reliably.",
} as const;
