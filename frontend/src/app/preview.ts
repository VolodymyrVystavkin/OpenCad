import { difference, union } from 'polyclip-ts';
import { ShapeUtils, Vector2 } from 'three';
import type { CadDocument, MeshData, Point, Profile } from './model';

type Section = Point[][][];
const segments = 128;
const rounded = (value: number) => Math.round(value * 1e8) / 1e8;

/** Open contour in profile-local coordinates. */
export function outline(profile: Profile): Point[] {
  if (profile.kind === 'polygon') return profile.points;
  const radius = profile.kind === 'circle' ? profile.radius : profile.cornerRadius;
  const dx = profile.kind === 'rectangle' ? profile.width / 2 - radius : 0;
  const dy = profile.kind === 'rectangle' ? profile.depth / 2 - radius : 0;
  if (!radius)
    return [
      [-dx, -dy],
      [dx, -dy],
      [dx, dy],
      [-dx, dy],
    ];

  const points: Point[] = [];
  const corners = [
    [dx, dy],
    [-dx, dy],
    [-dx, -dy],
    [dx, -dy],
  ];
  for (const [i, [x, y]] of corners.entries()) {
    // When the straight section vanishes the next arc supplies its endpoint.
    const count = segments / 4 + (i % 2 ? Number(dy > 0) : Number(dx > 0));
    for (let j = 0; j < count; j++) {
      const angle = (i * Math.PI) / 2 + (j * 2 * Math.PI) / segments;
      points.push([rounded(x + radius * Math.cos(angle)), rounded(y + radius * Math.sin(angle))]);
    }
  }
  return points;
}

function vertex(mesh: MeshData, point: Vector2, z: number): number {
  return mesh.positions.push(point.x, point.y, z) / 3 - 1;
}

// Clipping returns closed rings with CCW exteriors and CW holes.
function openRing(ring: Point[]): Vector2[] {
  // Clipping a section against a subsequent edit of itself can leave
  // zero-width spikes at shared edges. Remove them before triangulation.
  const points = ring.slice(0, -1).map(([x, y]) => new Vector2(x, y));
  return points.filter((p, i) => {
    const a = points[(i + points.length - 1) % points.length].clone().sub(p);
    const b = points[(i + 1) % points.length].clone().sub(p);
    return Math.abs(a.cross(b)) > 1e-10 * Math.max(a.length(), b.length());
  });
}

function caps(mesh: MeshData, section: Section, z: number, up: boolean) {
  for (const polygon of section) {
    const [outer, ...holes] = polygon.map(openRing).filter((ring) => ring.length >= 3);
    if (!outer) continue;
    const base = mesh.positions.length / 3;
    for (const ring of [outer, ...holes]) {
      mesh.area += ShapeUtils.area(ring);
      ring.forEach((a, i) => {
        const b = ring[(i + 1) % ring.length];
        vertex(mesh, a, z);
        mesh.edges.push(a.x, a.y, z, b.x, b.y, z);
      });
    }
    for (const [a, b, c] of ShapeUtils.triangulateShape(outer, holes)) {
      mesh.indices.push(base + a, base + (up ? b : c), base + (up ? c : b));
    }
  }
}

function walls(mesh: MeshData, ring: Vector2[], bottom: number, top: number) {
  if (ring.length < 3) return;
  mesh.volume += ShapeUtils.area(ring) * (top - bottom);
  const directions = ring.map((p, i) => ring[(i + 1) % ring.length].clone().sub(p).normalize());
  const corners = ring.map((p, i) => {
    const before = directions[(i + ring.length - 1) % ring.length];
    const incoming = vertex(mesh, p, bottom);
    vertex(mesh, p, top);
    // Share normals around smooth arcs. Split them at sharp corners.
    if (before.dot(directions[i]) > Math.cos(Math.PI / 24)) return { incoming, outgoing: incoming };
    const outgoing = vertex(mesh, p, bottom);
    vertex(mesh, p, top);
    mesh.edges.push(p.x, p.y, bottom, p.x, p.y, top);
    return { incoming, outgoing };
  });
  ring.forEach((p, i) => {
    const j = (i + 1) % ring.length;
    const a = corners[i].outgoing;
    const b = corners[j].incoming;
    mesh.area += p.distanceTo(ring[j]) * (top - bottom);
    // Four equal triangles keep the normal weights balanced on curved walls.
    const m = vertex(mesh, p.clone().lerp(ring[j], 0.5), (bottom + top) / 2);
    mesh.indices.push(a, b, m, b, b + 1, m, b + 1, a + 1, m, a + 1, a, m);
  });
}

/** Local, approximate mesh. Between any two feature heights the solid has
 * a constant cross section, so planar booleans suffice even for blind cuts. */
export function previewMesh(doc: CadDocument): MeshData {
  const mesh: MeshData = { positions: [], indices: [], edges: [], volume: 0, area: 0 };
  const features = doc.features
    .filter((f) => !f.hidden)
    .map((f) => {
      const contour = outline(f);
      const offsets: Point[] = [[0, 0], ...(f.copies ?? [])];
      const profiles = offsets.map(([dx, dy]) => [
        contour.map(([x, y]): Point => [rounded(x + f.x + dx), rounded(y + f.y + dy)]),
      ]);
      return { bottom: rounded(f.z), top: rounded(f.z + f.height), operation: f.operation, profiles };
    });
  const levels = [...new Set(features.flatMap((f) => [f.bottom, f.top]))].sort((a, b) => a - b);
  let below: Section = [];
  for (const [i, z] of levels.entries()) {
    let above: Section = [];
    for (const f of features) {
      if (z < f.bottom || z >= f.top) continue;
      if (f.operation === 'add') above = union(above, ...f.profiles);
      else if (above.length) above = difference(above, ...f.profiles);
    }
    // Only the exposed portions of the horizontal faces are visible.
    if (below.length) caps(mesh, above.length ? difference(below, above) : below, z, true);
    if (above.length) caps(mesh, below.length ? difference(above, below) : above, z, false);
    for (const polygon of above) {
      for (const ring of polygon) walls(mesh, openRing(ring), z, levels[i + 1]);
    }
    below = above;
  }
  return mesh;
}
