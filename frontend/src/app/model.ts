export type Point = [number, number];

export interface Parameters {
  id: string;
  name: string;
  operation: 'add' | 'cut';
  x: number;
  y: number;
  z: number;
  height: number;
  hidden: boolean;
  copies?: Point[];
}

export type Profile =
  | { kind: 'rectangle'; width: number; depth: number; cornerRadius: number }
  | { kind: 'circle'; radius: number }
  | { kind: 'polygon'; points: Point[] };

export type Feature = Parameters & Profile;
export interface CadDocument {
  material?: Material;
  name: string;
  features: Feature[];
}

export interface MeshData {
  bounds?: { min: number[]; max: number[] } | null;
  normals?: number[];
  positions: number[];
  indices: number[];
  edges: number[];
  volume: number;
  area: number;
}

export const materials = {
  aluminum: { label: 'Aluminum 6061', color: '#adc3e1', density: 2.7 },
  steel: { label: 'Stainless steel', color: '#b1bac5', density: 7.9 },
  brass: { label: 'Brass', color: '#ecbb6f', density: 8.5 },
  plastic: { label: 'ABS plastic', color: '#57b8b1', density: 1.04 },
  titanium: { label: 'Titanium', color: '#828fa6', density: 4.5 },
};
export type Material = keyof typeof materials;

export function example(): CadDocument {
  const holes: Point[] = [
    [92, 0],
    [0, 62],
    [92, 62],
  ];
  const shape = (
    name: string,
    z: number,
    height: number,
    profile: Profile,
    operation: 'add' | 'cut' = 'add',
    copies?: Point[],
  ): Feature => ({
    name,
    id: name.replaceAll(' ', '-'),
    z,
    height,
    ...profile,
    operation,
    x: copies ? -46 : 0,
    y: copies ? -31 : 0,
    copies,
    hidden: false,
  });
  return {
    name: 'Bearing Mount',
    material: 'aluminum',
    features: [
      shape('Base plate', 0, 12, { kind: 'rectangle', width: 120, depth: 90, cornerRadius: 14 }),
      shape('Flange', 12, 7, { kind: 'circle', radius: 36 }),
      shape('Hub', 19, 23, { kind: 'circle', radius: 30 }),
      shape('Center bore', 0, 42, { kind: 'circle', radius: 16 }, 'cut'),
      shape('Bearing seat', 36, 6, { kind: 'circle', radius: 21 }, 'cut'),
      shape('Mounting holes', 0, 12, { kind: 'circle', radius: 5 }, 'cut', holes),
      shape('Counterbores', 7, 5, { kind: 'circle', radius: 9 }, 'cut', holes),
    ],
  };
}

export function bounds(mesh: MeshData) {
  if (mesh.bounds) {
    const { min, max } = mesh.bounds;
    return { min, max, size: max.map((n, i) => n - min[i]) };
  }
  const min = [Infinity, Infinity, Infinity],
    max = [-Infinity, -Infinity, -Infinity];
  mesh.positions.forEach((v, i) => {
    const axis = i % 3;
    min[axis] = Math.min(min[axis], v);
    max[axis] = Math.max(max[axis], v);
  });
  return mesh.positions.length
    ? { min, max, size: max.map((v, i) => v - min[i]) }
    : { min: [0, 0, 0], max: [0, 0, 0], size: [0, 0, 0] };
}

export function reflected(f: Feature, axis: 'x' | 'y'): Feature {
  const sx = axis === 'x' ? 1 : -1;
  const sy = -sx;
  const reflect = ([x, y]: Point): Point => [x * sx, y * sy];
  return {
    ...f,
    x: f.x * sx,
    y: f.y * sy,
    copies: f.copies?.map(reflect),
    ...(f.kind === 'polygon' ? { points: f.points.map(reflect).reverse() } : {}),
  };
}
