import bundle from "./manifesto-bundle.json";

/**
 * Manifestos: one README-like file for Threadflo and one for each Living Map item, under `docs/manifesto/`.
 * A rating comes from judging an item against its manifesto, so the shape is fixed and parsed here.
 *
 *   ---
 *   id: module:purchase
 *   name: Purchase
 *   part: App
 *   parent: infra:threadflo
 *   status: draft            (draft | approved; founders approve by merging a pull request that sets it)
 *   revision: <sha256>       (written by the generator; HQ always recomputes it from the body)
 *   ---
 *   ## Purpose · ## Who it serves · ## Done means · ## How to check · ## Out of scope · ## Evidence so far
 *
 * "Done means" is a numbered list, one criterion a line, `1. D1: text`, or the line "No criteria written yet."
 * The revision of a manifesto is the SHA-256 of its body (everything after the front matter), with CRLF read as LF.
 * This file is pure and safe in the browser. Hashing is in `manifesto-revision.ts`. The files reach HQ through
 * `manifesto-bundle.json`, which `scripts/manifesto-generate.mjs` writes from the Markdown files.
 */

export const ROOT_MANIFESTO = "docs/manifesto/README.md";
export const NO_CRITERIA = "No criteria written yet.";
export const sections = ["Purpose", "Who it serves", "Done means", "How to check", "Out of scope", "Evidence so far"] as const;
export const manifestoLimits = { bytes: 12_000, criteria: 12, criterion: 400 };
const fields = ["id", "name", "part", "parent", "status", "revision"] as const;
const componentId = /^([a-z]+):([a-z0-9][a-z0-9._-]{1,60})$/;
const root = "infra:threadflo";

export type Criterion = { id: string; text: string };
export type Manifesto = {
  id: string; name: string; part: string; parent: string | null; status: "draft" | "approved";
  /** The revision written in the file. It differs from the body's own revision once someone edits the body. */
  stored: string;
  body: string; purpose: string; serves: string; criteria: Criterion[]; check: string; outOfScope: string; evidence: string;
  /** Sections beyond the six required ones, in file order. Only the Threadflo manifesto has them. */
  extra: { title: string; text: string }[];
};
export type LoadedManifesto = Manifesto & { path: string; revision: string };

/** `module:purchase` → `docs/manifesto/module/purchase.md`. The map root is the Threadflo manifesto itself. */
export function manifestoPath(id: string): string | null {
  if (id === root) return ROOT_MANIFESTO;
  const match = componentId.exec(id);
  return match ? `docs/manifesto/${match[1]}/${match[2]}.md` : null;
}

export function manifestoId(path: string): string | null {
  if (path === ROOT_MANIFESTO) return root;
  const match = /^docs\/manifesto\/([a-z]+)\/([a-z0-9][a-z0-9._-]{1,60})\.md$/.exec(path);
  const id = match && `${match[1]}:${match[2]}`;
  return id && id !== root ? id : null;
}

/** The body is what a revision covers: everything after the front matter. */
export function splitManifesto(text: string): { front: Record<string, string>; body: string } | null {
  const plain = text.replace(/\r\n/g, "\n");
  if (!plain.startsWith("---\n")) return null;
  const end = plain.indexOf("\n---\n", 3);
  if (end < 0) return null;
  const front: Record<string, string> = Object.create(null);
  for (const line of plain.slice(4, end).split("\n")) {
    const at = line.indexOf(": ");
    if (at < 1 || Object.hasOwn(front, line.slice(0, at))) return null;
    front[line.slice(0, at)] = line.slice(at + 2).trim();
  }
  return { front, body: plain.slice(end + 5) };
}

/** Parses and validates one manifesto. `problems` is empty when the file can be shown and judged as written. */
export function parseManifesto(text: string): { manifesto: Manifesto | null; problems: string[] } {
  const problems: string[] = [];
  const split = splitManifesto(text);
  if (!split) return { manifesto: null, problems: ["The front matter is missing or malformed."] };
  const { front, body } = split;
  if (Object.keys(front).join() !== fields.join()) problems.push("Front matter must be exactly: " + fields.join(", ") + ".");
  if (front.id !== root && !componentId.test(front.id ?? "")) problems.push("id is not a map item id.");
  if (front.status !== "draft" && front.status !== "approved") problems.push("status must be draft or approved.");
  if (!/^[0-9a-f]{64}$/.test(front.revision ?? "")) problems.push("revision must be a SHA-256.");
  if (!front.name || !front.part || !front.parent) problems.push("name, part and parent are required.");
  if (body.length > manifestoLimits.bytes) problems.push("The body is over " + manifestoLimits.bytes + " characters.");
  const found: { title: string; text: string }[] = [];
  for (const line of body.split("\n")) {
    const heading = /^## (.+)$/.exec(line);
    if (heading) found.push({ title: heading[1].trim(), text: "" });
    else if (found.length) found[found.length - 1].text += line + "\n";
  }
  for (const part of found) part.text = part.text.trim();
  const required = found.filter(part => (sections as readonly string[]).includes(part.title));
  if (required.map(part => part.title).join("|") !== sections.join("|")) problems.push("Sections must be, in this order: " + sections.join(", ") + ".");
  const read = (title: string) => required.find(part => part.title === title)?.text ?? "";
  const criteria: Criterion[] = [];
  const done = read("Done means");
  if (done !== NO_CRITERIA) {
    for (const line of done.split("\n")) {
      const item = /^\d+\. (D[1-9]\d?): (.+)$/.exec(line);
      if (item) criteria.push({ id: item[1], text: item[2].trim() });
      // A wrapped line continues the criterion above it.
      else if (criteria.length && /^\s+\S/.test(line)) criteria[criteria.length - 1].text += " " + line.trim();
      else if (line.trim()) problems.push("Done means must be a numbered list of `1. D1: text` lines, or \"" + NO_CRITERIA + "\"");
    }
    if (!criteria.length) problems.push("Done means has no criteria.");
    if (new Set(criteria.map(item => item.id)).size !== criteria.length) problems.push("Criterion ids must be unique.");
    if (criteria.length > manifestoLimits.criteria) problems.push("At most " + manifestoLimits.criteria + " criteria.");
    if (criteria.some(item => item.text.length > manifestoLimits.criterion)) problems.push("A criterion is over " + manifestoLimits.criterion + " characters.");
  }
  if (!read("Purpose")) problems.push("Purpose is empty.");
  return { problems: [...new Set(problems)], manifesto: {
    id: front.id ?? "", name: front.name ?? "", part: front.part ?? "", parent: !front.parent || front.parent === "none" ? null : front.parent,
    status: front.status === "approved" ? "approved" : "draft", stored: front.revision ?? "", body,
    purpose: read("Purpose"), serves: read("Who it serves"), criteria, check: read("How to check"),
    outOfScope: read("Out of scope"), evidence: read("Evidence so far"),
    extra: found.filter(part => !(sections as readonly string[]).includes(part.title)),
  } };
}

export const criteriaOf = (manifesto: Pick<Manifesto, "criteria"> | null | undefined): Criterion[] => manifesto?.criteria ?? [];
/** A manifesto without criteria cannot be judged. */
export const judgeable = (manifesto: Pick<Manifesto, "criteria"> | null | undefined) => criteriaOf(manifesto).length > 0;

type Bundled = { path: string; revision: string; text: string };
const files = bundle as Record<string, Bundled>;
const loaded = new Map<string, LoadedManifesto | null>();

/** The manifesto of a map item as bundled with this build, or null when the item has none that parses. */
export function manifestoFor(id: string): LoadedManifesto | null {
  if (!loaded.has(id)) {
    const file = Object.hasOwn(files, id) ? files[id] : null;
    const parsed = file ? parseManifesto(file.text) : null;
    loaded.set(id, file && parsed?.manifesto && !parsed.problems.length && parsed.manifesto.id === id
      ? { ...parsed.manifesto, path: file.path, revision: file.revision } : null);
  }
  return loaded.get(id) ?? null;
}
export const manifestoIds = () => Object.keys(files);

const repository = "https://github.com/Mady356/threadflo/";
/** The file on the default branch, where a founder edits it and opens a pull request. */
export const manifestoEditUrl = (path: string) => repository + "edit/main/" + path;
/** A file as it was at one commit: what a judge read. */
export const sourceUrl = (commit: string, path: string, lines?: string) =>
  repository + "blob/" + commit + "/" + path.split("/").map(encodeURIComponent).join("/") +
  (lines && /^\d+(-\d+)?$/.test(lines) ? "#L" + lines.replace("-", "-L") : "");
