import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import type { Feature } from './model';
import { outline, previewMesh } from './preview';

const plate: Feature = {
  id: 'base',
  name: 'Base',
  operation: 'add',
  hidden: false,
  x: 0,
  y: 0,
  z: 0,
  height: 5,
  kind: 'rectangle',
  width: 20,
  depth: 10,
  cornerRadius: 0,
};

function preview(...features: Feature[]) {
  const mesh = previewMesh({ name: 'Test', features });
  // Check the triangles independently of the section-based measurements.
  let volume = 0,
    area = 0;
  const point = (i: number) => new Vector3().fromArray(mesh.positions, 3 * mesh.indices[i]);
  for (let i = 0; i < mesh.indices.length; i += 3) {
    const a = point(i);
    const normal = point(i + 1)
      .sub(a)
      .cross(point(i + 2).sub(a));
    volume += normal.dot(a) / 6;
    area += normal.length() / 2;
  }
  expect(volume).toBeCloseTo(mesh.volume, 7);
  expect(area).toBeCloseTo(mesh.area, 7);
  return mesh;
}

describe('local extrusion preview', () => {
  it('renders only exposed surfaces where two solids meet', () => {
    const mesh = preview(plate, { ...plate, z: 5, width: 8, depth: 6 });
    expect(mesh.volume).toBe(1240);
    expect(mesh.area).toBe(840);
    expect(mesh.edges.length / 6).toBe(24);
  });

  it('cuts a pattern of circular blind pockets without vertical seams', () => {
    const mesh = preview(plate, {
      ...plate,
      operation: 'cut',
      kind: 'circle',
      x: -5,
      z: 2,
      radius: 2,
      copies: [[10, 0]],
    });
    expect(mesh.volume).toBeCloseTo(1000 - 24 * Math.PI, 1);
    expect(mesh.area).toBeCloseTo(700 + 24 * Math.PI, 1);
    // Only the four sharp outside corners have vertical edges, split at z=2.
    const vertical = mesh.edges.filter((z, i, e) => i % 6 === 2 && z !== e[i + 3]);
    expect(vertical).toHaveLength(8);
  });

  it('accepts clockwise polygons and respects feature order and suppression', () => {
    const cut: Feature = { ...plate, operation: 'cut' };
    const mesh = preview(
      cut,
      {
        ...plate,
        x: -20,
        z: -1,
        kind: 'polygon',
        points: [
          [0, 0],
          [0, 3],
          [4, 0],
        ],
      },
      { ...plate, hidden: true },
    );
    expect(mesh.volume).toBe(30);
    expect(mesh.area).toBe(72);
    expect(preview(plate, cut)).toEqual(preview());
  });

  it('allows a corner radius of half the width without duplicate points', () => {
    const slot: Feature = { ...plate, width: 4, depth: 10, cornerRadius: 2 };
    const points = outline(slot);
    expect(new Set(points.map((p) => p.join(','))).size).toBe(points.length);
    expect(preview(slot).volume).toBeCloseTo((24 + 4 * Math.PI) * 5, 1);
  });

  it('triangulates the exposed crescents between overlapping cylinders', () => {
    const mesh = preview(
      { ...plate, kind: 'circle', radius: 4, x: 4, y: 3, height: 2 },
      { ...plate, kind: 'circle', radius: 6, x: 2, y: -5, height: 1 },
    );
    expect(mesh.volume).toBeLessThan(Math.PI * (2 * 4 ** 2 + 6 ** 2));
  });
});
