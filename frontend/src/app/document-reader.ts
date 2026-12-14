import { fields, list, parsePart, type PartDocument } from './document';

function checkKey(id: string) {
  if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{1,80}$/.test(id)) throw new Error('Invalid project ID');
}

async function derivedId(role: 'sketch' | 'entity', projectId: string, featureId: string) {
  const key = JSON.stringify(['opencad/v2', role, projectId, featureId]);
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key));
  return role + '-' + Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, '0')).join('');
}

export async function readDocument(projectId: string, source: unknown): Promise<PartDocument> {
  checkKey(projectId);
  if (source && typeof source === 'object' && 'schemaVersion' in source) return parsePart(source);
  const old = fields(source, ['name', 'material', 'features'], 'Legacy document');
  const features = list(old['features'], 256, 'Legacy features');
  const entries = await Promise.all(
    features.map(async (raw) => {
      const f = fields(
        raw,
        [
          'id',
          'name',
          'operation',
          'x',
          'y',
          'z',
          'height',
          'hidden',
          'copies',
          'kind',
          'width',
          'depth',
          'cornerRadius',
          'radius',
          'points',
        ],
        'Legacy feature',
      );
      const { id, name, operation, x, y, z, height, hidden = false, copies = [], ...profile } = f;
      if (typeof id !== 'string' || [...id].length > 80) throw new Error('Invalid legacy feature ID');
      if (profile['kind'] === 'rectangle' && !('cornerRadius' in profile)) profile['cornerRadius'] = 0;
      const [sketchId, entityId] = await Promise.all([
        derivedId('sketch', projectId, id),
        derivedId('entity', projectId, id),
      ]);
      return {
        sketch: {
          id: sketchId,
          name,
          plane: 'XY',
          origin: [x, y],
          entities: [{ id: entityId, ...profile }],
        },
        recipe: {
          id,
          name,
          operation,
          sketchId,
          entityId,
          requires: [],
          startZ: z,
          height,
          suppressed: hidden,
          copies,
        },
      };
    }),
  );
  return parsePart({
    schemaVersion: 2,
    documentType: 'part',
    name: old['name'],
    units: 'mm',
    data: {
      material: 'material' in old ? old['material'] : 'aluminum',
      sketches: entries.map((entry) => entry.sketch),
      features: entries.map(({ recipe }, i) => ({
        ...recipe,
        inputFeatureId: i === 0 ? null : entries[i - 1].recipe.id,
      })),
    },
  });
}

// Restrict the reader to getItem. Browser and server copies stay independent.
export async function readBrowserPart(
  projectId: string,
  storage: Pick<Storage, 'getItem'> = localStorage,
) {
  checkKey(projectId);
  const raw = storage.getItem('opencad:part:' + projectId);
  if (raw === null) throw new Error('Missing browser project ' + projectId);
  const record = fields(JSON.parse(raw), ['info', 'doc'], 'Browser record');
  const info = fields(record['info'], ['id', 'name', 'updatedAt', 'local'], 'Browser metadata');
  if (
    info['id'] !== projectId ||
    typeof info['name'] !== 'string' ||
    typeof info['updatedAt'] !== 'string'
  )
    throw new Error('Invalid browser metadata for ' + projectId);
  return { info, document: await readDocument(projectId, record['doc']) };
}
