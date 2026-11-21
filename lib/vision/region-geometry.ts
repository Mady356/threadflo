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
