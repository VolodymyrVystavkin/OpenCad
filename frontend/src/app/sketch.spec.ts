import { describe, expect, it } from 'vitest';
import type { Feature, Point } from './model';
import { drawingBounds, gridStep, makeProfile, references } from './sketch.geometry';

describe('XY sketch', () => {
  it('fits visible profiles including shifted polygons and pattern instances', () => {
    const f: Feature = {
      id: 'A',
      name: 'Triangle',
      height: 10,
      operation: 'add',
      hidden: false,
      x: 4,
      y: -2,
      z: 0,
      kind: 'polygon',
      points: [
        [-1, 0],
        [1, 0],
        [0, 2],
      ],
      copies: [[12, -8]],
    };
    const items = references({ name: 'Part', features: [f, { ...f, x: -50, hidden: true }] });
    expect(items).toHaveLength(2);
    expect(drawingBounds(items)).toEqual({ x: 10, y: -5, width: 14, depth: 10 });
  });

  it('uses integer grid intervals with usable screen spacing', () => {
    for (const scale of [0.01, 0.05, 0.2, 0.5, 1, 3, 5, 12, 14, 65, 120]) {
      const step = gridStep(scale);
      expect(Number.isInteger(step)).toBe(true);
      expect(scale * step).toBeGreaterThanOrEqual(14);
      if (step > 1) expect(scale * step).toBeLessThan(36);
    }
  });

  it('creates a centered rectangle regardless of drag direction and a center-radius circle', () => {
    expect(
      makeProfile('rectangle', [
        [3, 7],
        [-4, 2],
      ]),
    ).toEqual({
      x: -0.5,
      y: 4.5,
      shape: { kind: 'rectangle', width: 7, depth: 5, cornerRadius: 0 },
    });
    expect(
      makeProfile('circle', [
        [4, 7],
        [7, 3],
      ]),
    ).toEqual({
      x: 4,
      y: 7,
      shape: { kind: 'circle', radius: 5 },
    });
    expect(
      makeProfile('circle', [
        [0, 0],
        [0, 0],
      ]),
    ).toBeNull();
    expect(
      makeProfile('rectangle', [
        [0, 0],
        [1, 0],
      ]),
    ).toBeNull();
  });

  it('converts a concave polygon to coordinates relative to its center', () => {
    const vertices: Point[] = [
      [2, 4],
      [8, 4],
      [8, 6],
      [4, 6],
      [4, 8],
      [2, 8],
    ];
    const result = makeProfile('polygon', vertices);
    expect(result).toEqual({
      x: 5,
      y: 6,
      shape: {
        kind: 'polygon',
        points: [
          [-3, -2],
          [3, -2],
          [3, 0],
          [-1, 0],
          [-1, 2],
          [-3, 2],
        ],
      },
    });
  });

  it('rejects crossing, touching, and backtracking outlines, including the last edge', () => {
    expect(
      makeProfile('polygon', [
        [0, 0],
        [2, 0],
        [0, 2],
        [2, 2],
      ]),
    ).toBeNull();
    expect(
      makeProfile('polygon', [
        [0, 0],
        [2, 0],
        [2, 2],
        [1, 0],
        [0, 2],
      ]),
    ).toBeNull();
    expect(
      makeProfile('polygon', [
        [0, 0],
        [3, 0],
        [1, 0],
      ]),
    ).toBeNull();
  });
});
