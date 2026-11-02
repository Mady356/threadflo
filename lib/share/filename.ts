/** Safe filename: keeps letters/digits, collapses the rest. Usable on server and client. */
export function fileSafe(name: string, fallback = "threadflo") {
  const s = String(name || "").normalize("NFKD").replace(/[^\w.-]+/g, "-").replace(/-+/g, "-").replace(/^-|-$/g, "").slice(0, 80);
  return s || fallback;
}

/** One photograph, named from its item code and saved role. */
export function shareImageName(code: string, role: string, mime: string, used = new Set<string>()) {
  const ext = mime === "image/png" ? "png" : mime === "image/webp" ? "webp" : mime === "image/gif" ? "gif" : "jpg";
  const base = `${fileSafe(code)}_${fileSafe(role || "photo")}`;
  let name = `${base}.${ext}`;
  let n = 2;
  while (used.has(name)) {
    name = `${base}-${n}.${ext}`;
    n += 1;
  }
  used.add(name);
  return name;
}
