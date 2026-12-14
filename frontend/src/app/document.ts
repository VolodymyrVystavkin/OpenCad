import { materials, type Material, type Point, type Profile } from './model';
import { distance, simplePolygon } from './sketch.geometry';

// Right-handed millimeters. Local XY maps to X, Y and extrusion follows +Z.
// XZ and YZ are reserved. No other work plane is valid in this contract.
export type Entity = Profile & { id: string };

export interface Sketch {
  id: string;
  name: string;
  plane: 'XY';
  origin: Point;
  entities: Entity[];
}

export interface Recipe {
  id: string;
  name: string;
  operation: 'add' | 'cut';
  sketchId: string;
  entityId: string;
  inputFeatureId: string | null;
  requires: string[];
  startZ: number;
  height: number;
  suppressed: boolean;
  copies: Point[];
}

export interface PartDocument {
  schemaVersion: 2;
  documentType: 'part';
  name: string;
  units: 'mm';
  data: {
    material: Material;
    sketches: Sketch[];
    features: Recipe[];
  };
}

export const MAX_BYTES = 8 * 1024 * 1024;
const MAX_FEATURES = 256;
const MAX_ENTITIES = 1024;

export function fields(value: unknown, allowed: string[], path: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error(path + ' must be an object');
  for (const key of Object.keys(value)) {
    if (!allowed.includes(key)) throw new Error(path + ' has unknown field ' + key);
  }
  return value as Record<string, unknown>;
}

export function list(value: unknown, max: number, path: string): unknown[] {
  if (!Array.isArray(value) || value.length > max)
    throw new Error(path + ' must be an array of at most ' + max + ' entries');
  return value;
}

function text(value: unknown, path: string, isId = false): string {
  if (typeof value !== 'string' || !value.trim() || /[\uD800-\uDFFF]/u.test(value))
    throw new Error('Invalid ' + path);
  const result = isId ? value : value.trim();
  if ([...result].length > (isId ? 80 : 120)) throw new Error(path + ' is too long');
  return result;
}

function number(value: unknown, path: string, min = -100000): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > 100000)
    throw new Error('Invalid ' + path);
  return value;
}

function point(value: unknown): Point {
  const [x, y] = list(value, 2, 'Point');
  return [number(x, 'X'), number(y, 'Y')];
}

function parseEntity(value: unknown): Entity {
  const e = fields(
    value,
    ['id', 'kind', 'width', 'depth', 'cornerRadius', 'radius', 'points'],
    'Entity',
  );
  const id = text(e['id'], 'entity ID', true);
  const kind = e['kind'];
  switch (kind) {
    case 'rectangle': {
      fields(e, ['id', 'kind', 'width', 'depth', 'cornerRadius'], id);
      const width = number(e['width'], 'width', 0.0001);
      const depth = number(e['depth'], 'depth', 0.0001);
      const cornerRadius = number(e['cornerRadius'], 'corner radius', 0);
      if (cornerRadius > Math.min(width, depth) / 2) throw new Error(id + ': invalid corner radius');
      return { id, kind, width, depth, cornerRadius };
    }
    case 'circle':
      fields(e, ['id', 'kind', 'radius'], id);
      return { id, kind, radius: number(e['radius'], 'radius', 0.0001) };
    case 'polygon': {
      fields(e, ['id', 'kind', 'points'], id);
      const points = list(e['points'], 256, 'Polygon points').map(point);
      return { id, kind, points };
    }
    default:
      throw new Error(id + ': unknown profile kind');
  }
}

function parseRecipe(value: unknown): Recipe {
  const f = fields(
    value,
    [
      'id',
      'name',
      'operation',
      'sketchId',
      'entityId',
      'inputFeatureId',
      'requires',
      'startZ',
      'height',
      'suppressed',
      'copies',
    ],
    'Feature',
  );
  const id = text(f['id'], 'feature ID', true);
  const operation = f['operation'];
  const suppressed = f['suppressed'];
  if (operation !== 'add' && operation !== 'cut') throw new Error(id + ': invalid operation');
  if (typeof suppressed !== 'boolean') throw new Error(id + ': invalid suppression');
  return {
    id,
    operation,
    suppressed,
    name: text(f['name'], 'feature name'),
    sketchId: text(f['sketchId'], 'sketch ID', true),
    entityId: text(f['entityId'], 'entity ID', true),
    inputFeatureId: f['inputFeatureId'] === null ? null : text(f['inputFeatureId'], 'body input', true),
    requires: list(f['requires'], MAX_FEATURES, 'Dependencies').map((v) => text(v, 'dependency', true)),
    startZ: number(f['startZ'], 'start Z'),
    height: number(f['height'], 'height', 0.0001),
    copies: list(f['copies'], 128, 'Offsets').map(point),
  };
}

function checkHistory(features: Recipe[], sketches: Set<string>, owners: Map<string, string>) {
  const byId = new Map(features.map((f) => [f.id, f]));
  if (byId.size !== features.length) throw new Error('Duplicate feature ID');
  const earlier = new Set<string>();
  let previous: string | null = null;
  let instances = 0;
  for (const f of features) {
    instances += 1 + f.copies.length;
    if (instances > 512) throw new Error('Too many extrusion instances');
    if (!sketches.has(f.sketchId)) throw new Error(f.id + ': missing sketch ' + f.sketchId);
    if (!owners.has(f.entityId)) throw new Error(f.id + ': missing entity ' + f.entityId);
    if (owners.get(f.entityId) !== f.sketchId) throw new Error(f.id + ': wrong entity owner');
    if (f.inputFeatureId !== previous) throw new Error(f.id + ': input must be the preceding feature');
    if (new Set(f.requires).size !== f.requires.length) throw new Error(f.id + ': duplicate dependency');
    // A strict backwards order excludes cycles without a second graph traversal.
    for (const parent of f.requires) {
      if (parent === f.id) throw new Error(f.id + ': self-reference');
      const dependency = byId.get(parent);
      if (!dependency) throw new Error(f.id + ': missing dependency ' + parent);
      if (!earlier.has(parent)) throw new Error(f.id + ': forward or cyclic dependency ' + parent);
      if (!f.suppressed && dependency.suppressed)
        throw new Error(f.id + ': suppressed dependency ' + parent);
    }
    earlier.add(f.id);
    previous = f.id;
  }
}

export function parsePart(value: unknown): PartDocument {
  const doc = fields(value, ['schemaVersion', 'documentType', 'name', 'units', 'data'], 'Document');
  if (doc['schemaVersion'] !== 2) throw new Error('Unsupported schema version');
  if (doc['documentType'] !== 'part') throw new Error('Unsupported document type');
  if (doc['units'] !== 'mm') throw new Error('Expected millimeters');
  const data = fields(doc['data'], ['material', 'sketches', 'features'], 'Part');
  const material = data['material'];
  if (typeof material !== 'string' || !Object.hasOwn(materials, material))
    throw new Error('Unknown material');
  const ids = new Set<string>();
  const owners = new Map<string, string>();
  let points = 0;
  const sketches = list(data['sketches'], 512, 'Sketches').map((raw): Sketch => {
    const s = fields(raw, ['id', 'name', 'plane', 'origin', 'entities'], 'Sketch');
    const id = text(s['id'], 'sketch ID', true);
    if (ids.has(id)) throw new Error('Duplicate sketch ID ' + id);
    ids.add(id);
    if (s['plane'] !== 'XY') throw new Error(id + ': unsupported sketch plane');
    const entities = list(s['entities'], MAX_ENTITIES, 'Entities').map((rawEntity) => {
      const entity = parseEntity(rawEntity);
      if (owners.has(entity.id)) throw new Error('Duplicate entity ID ' + entity.id);
      owners.set(entity.id, id);
      if (owners.size > MAX_ENTITIES) throw new Error('Too many entities');
      if (entity.kind === 'polygon') points += entity.points.length;
      if (points > 256 * 256) throw new Error('Too many polygon points');
      return entity;
    });
    return {
      id,
      name: text(s['name'], 'sketch name'),
      plane: 'XY',
      origin: point(s['origin']),
      entities,
    };
  });
  for (const sketch of sketches) {
    for (const e of sketch.entities) {
      if (e.kind !== 'polygon') continue;
      const { points } = e;
      const ring =
        points.length && !distance(points[0], points[points.length - 1]) ? points.slice(0, -1) : points;
      if (!simplePolygon(ring) || ring.some((p, i) => distance(p, ring[(i + 1) % ring.length]) <= 1e-7))
        throw new Error(e.id + ': degenerate or intersecting polygon edges');
    }
  }
  const features = list(data['features'], MAX_FEATURES, 'Features').map(parseRecipe);
  checkHistory(features, ids, owners);
  const result: PartDocument = {
    schemaVersion: 2,
    documentType: 'part',
    name: text(doc['name'], 'part name'),
    units: 'mm',
    data: { material: material as Material, sketches, features },
  };
  // As in Python, reserve 24 bytes per number, including the two JSON quotes.
  const budget = JSON.stringify(result, (_, v) => (typeof v === 'number' ? '0'.repeat(22) : v));
  if (new TextEncoder().encode(budget).length > MAX_BYTES) throw new Error('Document exceeds 8 MiB');
  return result;
}
