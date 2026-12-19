import type { Production } from "./advertising";

export const PRESETS = {
  portrait: { width: 720, height: 900 },
  square: { width: 720, height: 720 },
  vertical: { width: 720, height: 1280 },
} as const;

export type Recipe = {
  version: 1;
  production?: Production;
  title: string;
  caption: string;
  brand: string;
  approvedClaims: string;
  use: string;
  audienceHypothesis: string;
  customerEvidence: string;
  priorOutcome: string;
  preset: keyof typeof PRESETS;
  seconds: number;
};

function line(value: unknown, limit: number, field: string) {
  if (typeof value !== "string" || value.length > limit || /[\u0000-\u0008\u000b-\u001f]/.test(value))
    throw new Error(`${field} must be text up to ${limit} characters.`);
  return value.trim();
}

export function creativeRecipe(input: Record<string, unknown>): Recipe {
  const title = line(input.title, 48, "Headline");
  const caption = line(input.caption ?? "", 72, "Caption");
  const use = line(input.use ?? "", 100, "Intended use");
  const preset = input.preset;
  const seconds = Number(input.seconds);
  if (!title || !use) throw new Error("Enter a headline and intended use.");
  if (typeof preset !== "string" || !Object.hasOwn(PRESETS, preset)) throw new Error("Choose an export preset.");
  if (!Number.isInteger(seconds) || seconds < 4 || seconds > 12) throw new Error("Use a duration from 4 to 12 seconds.");
  return { version: 1, title, caption, use, preset: preset as Recipe["preset"], seconds,
    brand: line(input.brand ?? "", 800, "Brand instructions"),
    approvedClaims: line(input.approvedClaims ?? "", 800, "Approved claims"),
    audienceHypothesis: line(input.audienceHypothesis ?? "", 600, "Audience hypothesis"),
    customerEvidence: line(input.customerEvidence ?? "", 600, "Customer evidence"),
    priorOutcome: line(input.priorOutcome ?? "", 600, "Prior outcome") };
}
