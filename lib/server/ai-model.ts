/** Reads bills, slips and photos. Chosen 25 December 2026: OpenAI's "visual reasoning" model at USD 1 in / 5 out per million tokens. */
export const DEFAULT_VISION_MODEL = "gpt-6.1-terra";
/** OpenAI stops these on 14 January 2027. A server still naming one gets the default, so reading does not stop that day. */
const RETIRING = /^gpt-4(?:\.1|o)(?:-mini)?(?:-\d{4}-\d{2}-\d{2})?$/;
export const usableModel = (name?: string) => { const model = name?.trim(); return model && !RETIRING.test(model) ? model : null; };
export const visionModel = () => usableModel(process.env.OPENAI_VISION_MODEL) || usableModel(process.env.OPENAI_OCR_MODEL) || DEFAULT_VISION_MODEL;
/** Thinking counts against the output limit, so it is kept short for reading and off for one-line answers. Older models refuse the setting. */
export const reasoningFor = (model: string, effort: "none" | "low") => (/^gpt-[6-9]/.test(model) ? { reasoning: { effort } } : {});
