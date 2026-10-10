/** Safe filename: keeps letters/digits, collapses the rest. Usable on server and client. */
export function fileSafe(name: string, fallback = "threadflo") {
  const s = String(name || "").normalize("NFKD").replace(/[^\w.-]+/g, "-").replace(/-+/g, "-").replace(/^-|-$/g, "").slice(0, 80);
  return s || fallback;
}
