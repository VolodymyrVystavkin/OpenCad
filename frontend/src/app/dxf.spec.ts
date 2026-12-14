import { describe, expect, it } from 'vitest';
import { profilesDxf } from './dxf';
import type { Feature } from './model';

const plate: Feature = {
  id: 'plate',
  name: 'Base plate',
  operation: 'add',
  hidden: false,
  x: 10,
  y: 20,
  z: -3,
  height: 6,
  kind: 'rectangle',
  width: 20,
  depth: 10,
  cornerRadius: 2,
};

function entities(...features: Feature[]) {
  const text = profilesDxf({ name: 'Test', features }).trimEnd().split('\r\n');
  expect(text.length % 2).toBe(0);
  expect(text.slice(-2)).toEqual(['0', 'EOF']);
  const start = text.indexOf('$INSUNITS');
  expect(text.slice(start + 1, start + 3)).toEqual(['70', '4']);
  const results: Record<number, string[]>[] = [];
  for (let i = text.indexOf('ENTITIES') + 1; i < text.length; i += 2) {
    const code = Number(text[i]),
      value = text[i + 1];
    if (code === 0 && value === 'ENDSEC') break;
    if (code === 0) results.push({});
    (results[results.length - 1][code] ??= []).push(value);
  }
  return results;
}

describe('DXF profiles', () => {
  it('uses closed polylines with exact quarter arcs and no zero-length edges', () => {
    const [rounded, square, slot] = entities(
      plate,
      { ...plate, cornerRadius: 0 },
      { ...plate, cornerRadius: 5 },
    );
    expect(rounded).toMatchObject({
      0: ['LWPOLYLINE'],
      70: ['1'],
      90: ['8'],
      38: ['-3'],
      42: Array(4).fill(String(Math.tan(Math.PI / 8))),
    });
    expect(square[90]).toEqual(['4']);
    expect(square[42]).toBeUndefined();
    expect(slot[90]).toEqual(['6']);
    expect(slot[42]).toHaveLength(4);
  });

  it('applies circle copies in world coordinates while skipping hidden features', () => {
    const result = entities(
      { ...plate, hidden: true },
      { ...plate, operation: 'cut', kind: 'circle', radius: 4, copies: [[-10, 7]] },
    );
    expect(result).toHaveLength(2);
    expect(result[0]).toMatchObject({ 0: ['CIRCLE'], 10: ['10'], 20: ['20'], 30: ['-3'], 40: ['4'] });
    expect(result[1]).toMatchObject({ 10: ['0'], 20: ['27'], 8: result[0][8] });
  });

  it('translates polygon vertices and sanitizes duplicate layer names', () => {
    const name = 'Plate\r\n0\r\nEOF';
    const [poly, rect] = entities(
      {
        ...plate,
        name,
        kind: 'polygon',
        points: [
          [0, 0],
          [2, -1],
          [5, 3],
        ],
      },
      { ...plate, name },
    );
    expect(poly).toMatchObject({ 10: ['10', '12', '15'], 20: ['20', '19', '23'], 70: ['1'] });
    expect(poly[8][0]).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(poly[8]).not.toEqual(rect[8]);
  });
});
