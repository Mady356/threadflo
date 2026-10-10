"use client";

import type { ShareOutcome, SharePayload } from "./types";

/**
 * Device sharing (Web Share API Level 2) with honest fallbacks.
 *
 * - Requires a secure context (https or localhost) and a user gesture: call
 *   `handOff()` directly from the tap on an already-prepared payload, never
 *   after awaiting a download, or browsers drop the activation.
 * - "shared" means the share sheet accepted the handoff. It is not proof that
 *   anyone received the file.
 * - Files + text in one share is not supported everywhere (and WhatsApp may
 *   drop the text); we only combine them when `canShare` says so, and always
 *   offer the text separately.
 */

export type ShareSupport = {
  secure: boolean;
  api: boolean;
  files: boolean;
  filesWithText: boolean;
  text: boolean;
};

const hasNavigatorShare = () => typeof navigator !== "undefined" && typeof navigator.share === "function";

function canShareData(data: ShareData) {
  try {
    return typeof navigator.canShare === "function" ? navigator.canShare(data) : !data.files?.length;
  } catch {
    return false;
  }
}

export function shareSupport(payload: Pick<SharePayload, "files" | "text" | "title" | "url">): ShareSupport {
  const secure = typeof window !== "undefined" && window.isSecureContext;
  const api = secure && hasNavigatorShare();
  const files = api && payload.files.length > 0 && canShareData({ files: payload.files });
  const message = [payload.text, payload.url].filter(Boolean).join("\n");
  return {
    secure,
    api,
    files,
    filesWithText: files && Boolean(message) && canShareData({ files: payload.files, text: message }),
    text: api && Boolean(message) && canShareData({ text: message, title: payload.title }),
  };
}

/** Call synchronously from the user's tap. */
export async function handOff(payload: SharePayload, opts: { withText: boolean }): Promise<ShareOutcome> {
  const support = shareSupport(payload);
  if (!support.secure) return { status: "unsupported", reason: "Sharing needs a secure (https) connection. Download instead." };
  if (!support.api) return { status: "unsupported", reason: "This browser can't open the share sheet. Download, or copy the link." };
  const message = [payload.text, payload.url].filter(Boolean).join("\n");
  let data: ShareData;
  if (payload.files.length) {
    if (!support.files) return { status: "unsupported", reason: payload.files.length > 1 ? "This device can't share these files together. Share them one at a time, or download them." : "This device can't share this file type. Download it instead." };
    data = { files: payload.files, title: payload.title, ...(opts.withText && support.filesWithText ? { text: message } : {}) };
  } else {
    if (!message) return { status: "failed", reason: "Nothing to share." };
    data = { title: payload.title, text: payload.text || undefined, url: payload.url || undefined };
  }
  try {
    await navigator.share(data);
    return { status: "shared" };
  } catch (e) {
    const name = (e as DOMException)?.name;
    if (name === "AbortError") return { status: "cancelled" };
    if (name === "NotAllowedError") return { status: "failed", reason: "The browser blocked the share. Tap Share again." };
    if (name === "DataError" || name === "TypeError") return { status: "unsupported", reason: "This device rejected these files. Download them instead." };
    return { status: "failed", reason: "Sharing didn't open. Try again or download." };
  }
}

export function downloadFiles(files: File[]) {
  files.forEach((file, i) => {
    // Stagger so browsers don't collapse several downloads into one.
    setTimeout(() => {
      const url = URL.createObjectURL(file);
      const a = document.createElement("a");
      a.href = url;
      a.download = file.name;
      a.rel = "noopener";
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 30_000);
    }, i * 250);
  });
}

export async function copyText(text: string) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

/**
 * Opens WhatsApp with prepared text (the user picks the chat and taps Send).
 * Text and links only — this cannot attach files.
 */
export function whatsappTextUrl(text: string) {
  return `https://wa.me/?text=${encodeURIComponent(text.slice(0, 3500))}`;
}

export function isLikelyMobile() {
  if (typeof navigator === "undefined") return false;
  return /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && /Macintosh/.test(navigator.userAgent));
}

export { fileSafe } from "./filename";

export const SHARE_LIMIT_BYTES = 45 * 1024 * 1024;
