/** Normalized to the source image, independent of the browser viewport. */
export const COORDINATE_SPACE = "image-normalized-v1" as const;
export const REGION_KINDS = ["body", "border", "pallu", "motif"] as const;
export type RegionKind = (typeof REGION_KINDS)[number];
export type Point = { x: number; y: number };
export type Rectangle = { kind: "rectangle"; x: number; y: number; width: number; height: number };
export type Polygon = { kind: "polygon"; points: Point[] };
export type RegionGeometry = Rectangle | Polygon;

const finite = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);

export function pointerToNormalized(pointer: Point, box: { left: number; top: number; width: number; height: number }): Point | null {
  if (!(box.width > 0) || !(box.height > 0)) return null;
  const x = (pointer.x - box.left) / box.width;
  const y = (pointer.y - box.top) / box.height;
  if (!finite(x) || !finite(y)) return null;
  return { x: Math.min(1, Math.max(0, x)), y: Math.min(1, Math.max(0, y)) };
}

export function geometryError(geometry: RegionGeometry | null | undefined): string | null {
  if (!geometry || (geometry.kind !== "rectangle" && geometry.kind !== "polygon")) return "invalid_geometry";
  if (geometry.kind === "rectangle") {
    const { x, y, width, height } = geometry;
    if (![x, y, width, height].every(finite)) return "invalid_geometry";
    if (x < 0 || y < 0 || width <= 0 || height <= 0 || x + width > 1 + 1e-9 || y + height > 1 + 1e-9) return "invalid_geometry";
    return null;
  }
  const points = geometry.points;
  if (!Array.isArray(points) || points.length < 3 || points.length > 32) return "invalid_geometry";
  if (!points.every(point => finite(point?.x) && finite(point?.y) && point.x >= 0 && point.x <= 1 && point.y >= 0 && point.y <= 1)) return "invalid_geometry";
  if (points.every(point => point.x === points[0].x && point.y === points[0].y)) return "invalid_geometry";
  return null;
}

export function translateGeometry(geometry: RegionGeometry, dx: number, dy: number): RegionGeometry | null {
  const moved = geometry.kind === "rectangle"
    ? { ...geometry, x: geometry.x + dx, y: geometry.y + dy }
    : { kind: "polygon" as const, points: geometry.points.map(point => ({ x: point.x + dx, y: point.y + dy })) };
  return geometryError(moved) ? null : moved;
}

export type Handle = "nw" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w";

/** Upright frame for annotation. Orientation 6 and 8 swap the stored pixel axes; original bytes stay unchanged. */
export function uprightSize(width: number, height: number, orientation: number) {
  if (![1, 3, 6, 8].includes(orientation) || !(width > 0) || !(height > 0)) return null;
  return orientation === 6 || orientation === 8 ? { width: height, height: width } : { width, height };
}

export function aspectAgrees(displayedWidth: number, displayedHeight: number, width: number, height: number) {
  if (!(displayedWidth > 0) || !(displayedHeight > 0) || !(width > 0) || !(height > 0)) return false;
  return Math.abs(displayedWidth / displayedHeight - width / height) / (width / height) < 0.08;
}

export function resizeRectangle(rect: Rectangle, handle: Handle, point: Point): Rectangle | null {
  const right = rect.x + rect.width;
  const bottom = rect.y + rect.height;
  const x1 = handle.includes("w") ? point.x : rect.x;
  const y1 = handle.includes("n") ? point.y : rect.y;
  const x2 = handle.includes("e") ? point.x : right;
  const y2 = handle.includes("s") ? point.y : bottom;
  const next: Rectangle = { kind: "rectangle", x: Math.min(x1, x2), y: Math.min(y1, y2), width: Math.abs(x2 - x1), height: Math.abs(y2 - y1) };
  return geometryError(next) ? null : next;
}

export function moveVertex(polygon: Polygon, index: number, point: Point): Polygon | null {
  if (!polygon.points[index]) return null;
  const next: Polygon = { kind: "polygon", points: polygon.points.map((item, itemIndex) => itemIndex === index ? point : item) };
  return geometryError(next) ? null : next;
}

export function nearestVertex(points: Point[], point: Point, limit = 0.04) {
  let best = -1;
  let distance = limit;
  points.forEach((item, index) => {
    const gap = Math.hypot(item.x - point.x, item.y - point.y);
    if (gap <= distance) { best = index; distance = gap; }
  });
  return best;
}

export function rectangleHandle(rect: Rectangle, point: Point, limit = 0.04): Handle | "move" | null {
  const spots: [Handle, Point][] = [
    ["nw", { x: rect.x, y: rect.y }], ["ne", { x: rect.x + rect.width, y: rect.y }],
    ["se", { x: rect.x + rect.width, y: rect.y + rect.height }], ["sw", { x: rect.x, y: rect.y + rect.height }],
    ["n", { x: rect.x + rect.width / 2, y: rect.y }], ["e", { x: rect.x + rect.width, y: rect.y + rect.height / 2 }],
    ["s", { x: rect.x + rect.width / 2, y: rect.y + rect.height }], ["w", { x: rect.x, y: rect.y + rect.height / 2 }],
  ];
  let best: Handle | null = null;
  let distance = limit;
  for (const [handle, spot] of spots) {
    const gap = Math.hypot(spot.x - point.x, spot.y - point.y);
    if (gap <= distance) { best = handle; distance = gap; }
  }
  if (best) return best;
  if (point.x >= rect.x && point.x <= rect.x + rect.width && point.y >= rect.y && point.y <= rect.y + rect.height) return "move";
  return null;
}
