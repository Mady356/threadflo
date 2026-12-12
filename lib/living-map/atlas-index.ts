import { legacyRouteDestination } from "../threadflo/routes";

// Reference exports and historical captures share this immutable review baseline.
// Never use the checkout's HEAD to imply a fresh run of the design suite.
export const designRevision = "dab365e510e003792f8e2c82ec5155ea187d8793";
export const designFolder = "docs/implementation/2026-11-27-v3/parity/";
export const designSource = "https://github.com/Mady356/threadflo/blob/" + designRevision + "/" + designFolder;
export const designFrame = (id: string) =>
  "https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7/Threadflo?node-id=" + id.replace(":", "-");

// The original family numbers are part of the atlas contract. Look them up by
// a stable representative node so reordering a file never relabels existing work.
const anchors = [
  "2931:22227", "2873:90094", "2931:22397", "2873:92615", "2873:92645", "2931:22585", "2873:92218",
  "2940:22547", "2940:22772", "2940:23104", "2940:24003", "2941:24015", "2941:25185",
  "2956:26634", "2956:27661", "2957:28163", "2959:29539", "2959:31143", "2959:32769",
  "2965:33119", "2965:34130", "2965:34548", "2965:34681", "2965:34797", "2965:34986",
  "2965:33476", "2965:38324", "2965:33920", "2965:38559",
  "2973:98493", "2973:98739", "2973:98965", "2973:99298", "2973:99629",
];
type Frame = { node: string; module: string; state: string; reference: string };
type Review = Frame & {
  family: string; figma: string; actual: { file: string }[]; dependency?: string;
  status: string; functionalStatus: string; productionReadiness: string;
};
export type DesignRow = {
  id: string; area: string; title: string; family: number;
  visual: string; functional: string; readiness: string; dependency?: string;
  captures: string[];
};
export type DesignIndex = { families: string[]; rows: DesignRow[] };
type Scope = { frames: string[]; families: number[] };

// Work only with approved references. Omit fixture URLs, account identifiers,
// reviewer notes, internal test data and all arbitrary registry-supplied URLs.
export function projectDesigns(states: Review[], inventory: Frame[]): DesignIndex {
  const source = new Map(inventory.map(frame => [frame.node, frame]));
  const byId = new Map(states.map(row => [row.node, row]));
  const families = anchors.map(id => byId.get(id)?.family ?? "");
  if (source.size !== inventory.length || byId.size !== states.length || source.size !== byId.size ||
    families.includes("") || new Set(families).size !== families.length) throw new Error("design_inventory_drift");

  const rows = states.map(row => {
    const frame = source.get(row.node);
    const slug = row.node.replace(":", "-");
    const family = families.indexOf(row.family);
    if (!frame || !/^\d+:\d+$/.test(row.node) || row.module !== frame.module || row.state !== frame.state ||
      row.reference !== frame.reference || frame.reference !== "reference/" + slug + ".png" ||
      row.figma !== designFrame(row.node) || family < 0) throw new Error("design_reference_drift " + row.node);
    const captures = row.actual.map(capture => {
      if (!capture.file.startsWith("actual/" + slug + "-") || !/^actual\/[\w-]+\.png$/.test(capture.file))
        throw new Error("design_capture_drift " + row.node);
      return capture.file;
    });
    return {
      id: row.node, title: row.state.replace(/^APPROVED · /, ""), area: row.module, family,
      visual: row.status, functional: row.functionalStatus, readiness: row.productionReadiness,
      dependency: row.dependency, captures,
    };
  });
  return { families, rows };
}

export function hasDesign(scope: Scope, row: DesignRow) {
  return scope.families.includes(row.family) || scope.frames.some(id => id.replace("-", ":") === row.id);
}

export function designMatches(row: DesignRow, family: string, query: string) {
  const text = [row.area, row.id, row.id.replace(":", "-"), row.title, family, row.dependency, row.readiness].join(" ").toLowerCase();
  return query.trim().toLowerCase().split(/\s+/).every(term => text.includes(term));
}

export type RouteKind = "page" | "redirect" | "unavailable" | "api" | "handler";
export type RouteRow = {
  kind: RouteKind;
  file: string;
  path: string;
  destination?: string;
  frames: string[];
};
export type CoverageIndex = DesignIndex & { routes: RouteRow[] };
type CapturedState = { node: string; actual: { file?: string; route?: string | null }[] };

export function routeFiles(paths: Iterable<string>): string[] {
  const matches = Array.from(paths).filter(file => file.startsWith("app/") && /\/(page|route)\.[tj]sx?$/.test(file));
  for (const file of matches) {
    if (!/^app\/[a-zA-Z0-9_/()[\].@-]+$/.test(file) || file.split("/").some(part => !part || part === "." || part === "..")
      || /[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}/i.test(file)) {
      throw new Error("unsafe_route_manifest");
    }
  }
  return Array.from(new Set(matches)).sort();
}

export function projectRoutes(files: string[], states: CapturedState[]): RouteRow[] {
  const routes: RouteRow[] = routeFiles(files).map(file => {
    const segments = file.split("/").slice(1, -1).filter(part => !/^\(.+\)$/.test(part) && !part.startsWith("@"));
    const path = "/" + segments.join("/");
    if (!/\/page\.[tj]sx?$/.test(file)) return { file, path, kind: path.startsWith("/api/") ? "api" : "handler", frames: [] };
    const target = legacyRouteDestination(path);
    const kind = !target ? "page" : target.startsWith("/more/unavailable?") ? "unavailable" : "redirect";
    return { file, path, kind, destination: kind === "redirect" ? target?.split("?")[0] : undefined, frames: [] };
  });

  // Prefer literal pages (e.g. /products/new) over /products/[id].
  // Group routes and named parameters come from repository paths only.
  const pages = routes.filter(row => row.kind !== "api" && row.kind !== "handler");
  const literal = new Map(pages.filter(row => !row.path.includes("[")).map(row => [row.path, row]));
  const dynamic = pages.filter(row => row.path.includes("[")).map(row => ({ row, segments: row.path.split("/") }));
  for (const { node, actual } of states) {
    for (const { route } of actual) {
      if (!route?.startsWith("/") || route.startsWith("//")) continue;
      const path = route.split(/[?#]/)[0].replace(/\/+$/, "") || "/";
      const parts = path.split("/");
      const page = literal.get(path) ?? dynamic.find(({ segments }) => segments.length === parts.length &&
        segments.every((part, i) => part === parts[i] || /^\[[^/]+\]$/.test(part)))?.row;
      if (page && !page.frames.includes(node)) page.frames.push(node);
    }
  }
  return routes;
}
