import type { CadDocument, Point, Profile } from './model';

export type SketchProfile = { x: number; y: number; shape: Profile };

export const distance = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1]);
export const round = (v: number) => Math.round(v * 1000) / 1000;

// A 1, 2, 5 sequence keeps grid crossings visible with at least 14px between them.
export function gridStep(scale: number): number {
  const target = Math.max(1, 14 / scale);
  const base = 10 ** Math.floor(Math.log10(target));
  return (target <= base ? 1 : target <= 2 * base ? 2 : target <= 5 * base ? 5 : 10) * base;
}

function bounds(points: Point[]) {
  const xs = points.map((p) => p[0]);
  const ys = points.map((p) => p[1]);
  const left = Math.min(...xs),
    right = Math.max(...xs);
  const bottom = Math.min(...ys),
    top = Math.max(...ys);
  return { x: (left + right) / 2, y: (bottom + top) / 2, width: right - left, depth: top - bottom };
}

export function references(doc: CadDocument) {
  return doc.features
    .filter((f) => !f.hidden)
    .flatMap((feature) =>
      [[0, 0], ...(feature.copies ?? [])].map(([dx, dy]) => ({
        feature,
        x: feature.x + dx,
        y: feature.y + dy,
      })),
    );
}

export function drawingBounds(items: ReturnType<typeof references>) {
  const corners: Point[] = [];
  for (const { feature: f, x, y } of items) {
    const box =
      f.kind === 'polygon'
        ? bounds(f.points)
        : f.kind === 'circle'
          ? { x: 0, y: 0, width: 2 * f.radius, depth: 2 * f.radius }
          : { x: 0, y: 0, width: f.width, depth: f.depth };
    corners.push(
      [x + box.x - box.width / 2, y + box.y - box.depth / 2],
      [x + box.x + box.width / 2, y + box.y + box.depth / 2],
    );
  }
  return corners.length ? bounds(corners) : { x: 0, y: 0, width: 120, depth: 90 };
}

function side(a: Point, b: Point, p: Point): number {
  const cross = (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]);
  return Math.abs(cross) < 1e-8 ? 0 : Math.sign(cross);
}

function intersects(a: Point, b: Point, c: Point, d: Point): boolean {
  // Bounding intervals separate disjoint collinear segments.
  for (const axis of [0, 1]) {
    if (
      Math.max(a[axis], b[axis]) < Math.min(c[axis], d[axis]) ||
      Math.max(c[axis], d[axis]) < Math.min(a[axis], b[axis])
    )
      return false;
  }
  return side(a, b, c) * side(a, b, d) <= 0 && side(c, d, a) * side(c, d, b) <= 0;
}

export function simplePolygon(points: Point[]): boolean {
  const n = points.length;
  if (n < 3 || n > 256) return false;
  for (let i = 0; i < n; i++) {
    const a = points[i],
      b = points[(i + 1) % n];
    const c = points[(i + 2) % n];
    if (distance(a, b) === 0) return false;
    if (!side(a, b, c) && (b[0] - a[0]) * (c[0] - b[0]) + (b[1] - a[1]) * (c[1] - b[1]) < 0)
      return false;
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue;
      if (intersects(a, b, points[j], points[(j + 1) % n])) return false;
    }
  }
  return true;
}

export function makeProfile(kind: Profile['kind'], points: Point[]): SketchProfile | null {
  if (points.length < 2) return null;
  const { x, y, width, depth } = bounds(points);
  if (kind === 'circle') {
    const radius = round(distance(points[0], points[1]));
    return radius > 0 && radius <= 100_000
      ? { x: points[0][0], y: points[0][1], shape: { kind, radius } }
      : null;
  }
  if (kind === 'rectangle') {
    return width && depth && width <= 100_000 && depth <= 100_000
      ? { x, y, shape: { kind, width: round(width), depth: round(depth), cornerRadius: 0 } }
      : null;
  }
  if (!simplePolygon(points)) return null;
  const relative: Point[] = points.map((p) => [p[0] - x, p[1] - y]);
  if (relative.some((p) => Math.max(Math.abs(p[0]), Math.abs(p[1])) > 100_000)) return null;
  return { x, y, shape: { kind, points: relative } };
}
