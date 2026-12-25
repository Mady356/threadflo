"use client";
import { useEffect } from "react";
import { useAuth } from "@/lib/auth";
import { forgetPieceCodes, fullPieceCode, shortPieceCode } from "@/lib/scanner/piece-code";

/** Search and scan boxes only. A note, a name or an item's own code is never rewritten. */
const looksFor = (input: HTMLInputElement) => ["text", "search", ""].includes(input.type) && !input.readOnly && /search|scan|barcode|find|piece/i.test(`${input.placeholder} ${input.getAttribute("aria-label") ?? ""}`);

/**
 * A barcode gun types into whichever box is open. When what was typed is a short piece code, the box gets the piece's
 * permanent code instead, so every screen finds it without knowing short codes exist. Enter waits for that.
 */
export function watchShortCodes(root: Document, full: (code: string) => Promise<string> = fullPieceCode) {
  const waiting = new WeakMap<HTMLInputElement, { enter: boolean }>();
  const typed = (event: Event) => {
    const input = event.target;
    if (!(input instanceof HTMLInputElement) || !looksFor(input)) return;
    const value = input.value;
    waiting.delete(input);
    if (!shortPieceCode(value)) return;
    const task = { enter: false };
    waiting.set(input, task);
    void full(value).catch(() => value).then((code) => {
      if (waiting.get(input) !== task || input.value !== value) return; // they typed on
      waiting.delete(input);
      if (code !== value) {
        // The browser's own setter, so React sees the change as if it were typed.
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, code);
        input.dispatchEvent(new Event("input", { bubbles: true }));
      }
      if (task.enter) setTimeout(() => {
        const go = input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", code: "Enter", bubbles: true, cancelable: true }));
        if (go) input.form?.requestSubmit();
      }, 0);
    });
  };
  const pressed = (event: KeyboardEvent) => {
    const task = event.key === "Enter" && event.target instanceof HTMLInputElement ? waiting.get(event.target) : undefined;
    if (!task) return;
    task.enter = true; event.preventDefault(); event.stopPropagation();
  };
  root.addEventListener("input", typed); root.addEventListener("keydown", pressed, true);
  return () => { root.removeEventListener("input", typed); root.removeEventListener("keydown", pressed, true); };
}
export function ShortPieceCodes() {
  const user = useAuth().user, scope = `${user?.id}:${user?.businessId}`;
  useEffect(() => forgetPieceCodes, [scope]);
  useEffect(() => watchShortCodes(document), []);
  return null;
}
