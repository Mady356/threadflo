import { indexedDecisionId } from "./brain-index";
import { getNode } from "./graph";
import { validNoteId } from "./component-notes";

export function invalid(): never { throw new Error("invalid_command"); }
export function object(value: unknown, keys: string[]): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value) ||
      Object.keys(value).some(key => !keys.includes(key))) return invalid();
  return value as Record<string, unknown>;
}
export function short(value: unknown, max: number) {
  if (typeof value !== "string" || !value.trim() || value.length > max || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value)) return invalid();
  return value.trim();
}
export function id(value: unknown) {
  return validNoteId(value) ? value : invalid();
}
export function revision(value: unknown) {
  const result = short(value, 250);
  return /^[\w.-]+$/.test(result) ? result : invalid();
}
export function version(value: unknown) {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 1 ? value : invalid();
}
export function list<T>(value: unknown, max: number, parse: (item: unknown) => T) {
  if (!Array.isArray(value) || value.length > max) return invalid();
  return [...new Set(value.map(parse))];
}
export function component(value: unknown) {
  return typeof value === "string" && Boolean(getNode(value)) ? value : invalid();
}
export function link(value: unknown) {
  try {
    const url = new URL(short(value, 500));
    if (url.protocol !== "https:" || url.username || url.password) return invalid();
    return url.href;
  } catch { return invalid(); }
}
export function decisionRef(value: unknown) {
  const ref = object(value, ["id", "revision"]);
  return { id: typeof ref.id === "string" && indexedDecisionId(ref.id) ? ref.id : id(ref.id), revision: revision(ref.revision) };
}
