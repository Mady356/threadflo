import { object, validateSchema, type Schema } from "@/lib/vision/contracts";
const text: Schema = { type: ["string", "null"], maxLength: 2000 };
export const jobSlipSchema = object({
  kind: { type: "string", enum: ["job_order", "job_receipt", "unknown"] },
  reference: text, worker: text, work: text, dueDate: text, instructions: text,
  expectedOutput: text,
  lines: { type: "array", maxItems: 100, items: object({
    text, code: text, unit: text,
    quantity: { type: ["number", "null"], minimum: 0, maximum: 1000000 },
    confidence: { type: "number", minimum: 0, maximum: 1 },
  }) },
  warnings: { type: "array", maxItems: 10, items: { type: "string", maxLength: 500 } },
});
export type JobSlip = {
  kind: "job_order" | "job_receipt" | "unknown";
  reference: string | null; worker: string | null; work: string | null;
  dueDate: string | null; instructions: string | null; expectedOutput: string | null;
  lines: { text: string | null; code: string | null; unit: string | null; quantity: number | null; confidence: number }[];
  warnings: string[];
};
export function parseJobSlip(value: unknown): JobSlip {
  validateSchema(value, jobSlipSchema);
  return value as JobSlip;
}
