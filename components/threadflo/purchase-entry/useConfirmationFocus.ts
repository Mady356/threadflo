"use client";
import { useEffect, useRef } from "react";
/** Keep keyboard navigation within a destructive confirmation and restore focus. */
export function useConfirmationFocus(
  labelId: string,
  onClose: () => void,
  busy = false,
) {
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const el = document.querySelector<HTMLElement>(
      `[aria-labelledby="${labelId}"]`,
    );
    if (!el) return;
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !busy) {
        e.preventDefault();
        close.current();
      }
      if (e.key !== "Tab") return;
      const controls = Array.from(
        el.querySelectorAll<HTMLElement>(
          'button:not(:disabled),a[href],input:not(:disabled),select:not(:disabled),textarea:not(:disabled),[tabindex="0"]',
        ),
      );
      const first = controls[0],
        last = controls.at(-1);
      if (!first) {
        e.preventDefault();
        return;
      }
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last?.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };
    el.addEventListener("keydown", key);
    return () => {
      el.removeEventListener("keydown", key);
      previous?.focus();
    };
  }, [busy, labelId]);
}
